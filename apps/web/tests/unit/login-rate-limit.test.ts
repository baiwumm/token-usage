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

beforeEach(() => {
  delete process.env.TOKEN_USAGE_DEMO;
  __resetRateLimitForTests();
});

afterEach(() => {
  delete process.env.TOKEN_USAGE_DEMO;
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
    process.env.TOKEN_USAGE_DEMO = "on";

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
