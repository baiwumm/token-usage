import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { __resetRateLimitForTests } from "@/lib/api/rate-limit";
import { proxy } from "@/proxy";

function request(path: string, ip = "203.0.113.10"): NextRequest {
  return new NextRequest(`http://app.localhost${path}`, {
    headers: { "x-forwarded-for": ip },
  });
}

function isPassThrough(response: Response): boolean {
  return response.headers.get("x-middleware-next") === "1";
}

const DEMO_ENV_KEYS = [
  "TOKEN_USAGE_DEMO",
  "TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_URL",
  "TOKEN_USAGE_DEMO_EMAIL",
  "TOKEN_USAGE_DEMO_PASSWORD",
  "TOKEN_USAGE_DASHBOARD_URL",
] as const;

let savedDemoEnv: Record<(typeof DEMO_ENV_KEYS)[number], string | undefined>;

beforeEach(() => {
  savedDemoEnv = Object.fromEntries(
    DEMO_ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as typeof savedDemoEnv;
  __resetRateLimitForTests();
});

afterEach(() => {
  for (const key of DEMO_ENV_KEYS) {
    const value = savedDemoEnv[key];

    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  __resetRateLimitForTests();
});

describe("login entry-point rate limits", () => {
  it("limits /login across query variants under one client IP", async () => {
    for (let index = 0; index < 30; index += 1) {
      const response = await proxy(
        request(`/login?next=${encodeURIComponent(`/sessions?page=${index}`)}`),
      );

      expect(isPassThrough(response)).toBe(true);
    }

    const limited = await proxy(request("/login?next=%2Fprojects"));

    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "Rate limit exceeded" });
    expect(limited.headers.get("cache-control")).toBe("no-store");
    expect(limited.headers.get("retry-after")).toBe("2");
    expect(limited.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(isPassThrough(await proxy(request("/login", "203.0.113.11")))).toBe(
      true,
    );
  });

  it("limits demo-login before the route can call Supabase Auth", async () => {
    // proxy checks demoMisconfiguration() before rateLimitResponse: supply a
    // valid demo env so the request reaches the rate-limit gate.
    process.env.TOKEN_USAGE_DEMO = "on";
    process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF = "ipvyswlsnnciomcfyyma";
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      "https://ipvyswlsnnciomcfyyma.supabase.co";
    delete process.env.SUPABASE_URL;
    delete process.env.TOKEN_USAGE_DASHBOARD_URL;
    process.env.TOKEN_USAGE_DEMO_EMAIL = "demo@example.invalid";
    process.env.TOKEN_USAGE_DEMO_PASSWORD = "fake-demo-password";

    for (let index = 0; index < 10; index += 1) {
      const response = await proxy(
        request(
          `/api/app/demo-login?next=${encodeURIComponent(`/sessions?page=${index}`)}`,
        ),
      );

      expect(isPassThrough(response)).toBe(true);
    }

    const limited = await proxy(request("/api/app/demo-login?next=%2F"));

    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "Rate limit exceeded" });
    expect(limited.headers.get("retry-after")).toBe("6");
    expect(
      isPassThrough(
        await proxy(request("/api/app/demo-login", "203.0.113.12")),
      ),
    ).toBe(true);
  });
});

describe("login query canonicalization", () => {
  it("keeps one safe next and one callback error, dropping unknown parameters", async () => {
    const response = await proxy(
      request(
        "/login?next=%2Fsessions%3Fsource%3Dcodex&utm_source=x&next=%2Fprojects&error=oauth_access_denied&error=ignored",
      ),
    );
    const target = new URL(response.headers.get("location") || "");

    expect(response.status).toBe(307);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("next")).toBe("/sessions?source=codex");
    expect(target.searchParams.get("error")).toBe("oauth_access_denied");
    expect([...target.searchParams.keys()]).toEqual(["next", "error"]);
  });

  it("drops unsafe next values and leaves a clean login URL", async () => {
    const response = await proxy(
      request("/login?next=https%3A%2F%2Fevil.example%2F&utm_source=x"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://app.localhost/login");
  });

  it.each(["/\t/evil.example", "/\n/evil.example", "/\r/evil.example"])(
    "drops a control-character next value %j",
    async (candidate) => {
      const response = await proxy(
        request(`/login?next=${encodeURIComponent(candidate)}`),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        "http://app.localhost/login",
      );
    },
  );

  it("does not redirect an already canonical login URL", async () => {
    expect(
      isPassThrough(
        await proxy(
          request("/login?next=%2Fsessions&error=auth_exchange_failed"),
        ),
      ),
    ).toBe(true);
  });
});
