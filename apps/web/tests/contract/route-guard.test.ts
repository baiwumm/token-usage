// Route-guard tests (docs/requirements.md 路由约定, 2026-10-24).
//
// The proxy contract gate must stay byte-identical to M1 (OPTIONS 204 / 405
// envelope / GET+POST pass-through, session never consulted); the page guard
// redirects unauthenticated browsers to /login carrying the original path +
// query in ?next= (the pairing link's ?user_code= must survive), except the
// bare-domain hit on / which omits the redundant parameter.

import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { FakeSupabase } from "../helpers/fake-supabase";

import { USER_EMAIL, USER_ID, initContractEnv, seedScenario } from "./helpers";

import { ACHIEVEMENTS } from "@/lib/achievements/catalog";
import { __resetRateLimitForTests } from "@/lib/api/rate-limit";
import { PROTECTED_PAGES, config, proxy } from "@/proxy";

const fake = new FakeSupabase();

interface CapturedCookie {
  name: string;
  value: string;
}

let sessionCookies: CapturedCookie[] = [];
let guardSession: { accessToken: string } | null = null;

beforeAll(async () => {
  initContractEnv(await fake.listen());
  seedScenario(fake);

  const user = fake.registerPasswordUser(USER_EMAIL, "test-password", USER_ID);
  const session = fake.mintSession(user, "password");

  guardSession = session;
  sessionCookies = await cookieSessionFor(
    session.accessToken,
    session.refreshToken,
  );
});

afterAll(async () => {
  await fake.close();
});

beforeEach(() => {
  __resetRateLimitForTests();
  seedScenario(fake);
  // seedScenario resets the auth-user map; re-register the minted access
  // token the session cookies carry.
  fake.authUsers.set(guardSession!.accessToken, {
    id: USER_ID,
    email: USER_EMAIL,
  });
});

/** Build the real @supabase/ssr cookie payload for a minted session. */
async function cookieSessionFor(
  accessToken: string,
  refreshToken: string,
): Promise<CapturedCookie[]> {
  const captured: CapturedCookie[] = [];
  const client = createServerClient(fake.url, "fake-publishable-key", {
    cookies: {
      getAll: () => [],
      setAll: (cookies) => {
        captured.push(...cookies.map(({ name, value }) => ({ name, value })));
      },
    },
  });
  const { error } = await client.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });

  if (error) throw error;
  // The SIGNED_IN flush runs on the auth state listener.
  await new Promise((resolve) => setTimeout(resolve, 100));

  return captured;
}

function guardRequest(
  path: string,
  cookies: CapturedCookie[] = [],
  method = "GET",
  headers: Record<string, string> = {},
): NextRequest {
  const cookieHeader = cookies
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");

  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { ...headers, ...(cookieHeader ? { cookie: cookieHeader } : {}) },
  });
}

function expectNext(response: Response): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("x-middleware-next")).toBe("1");
  expect(response.headers.get("location")).toBeNull();
}

function redirectTarget(response: Response): URL {
  expect([301, 302, 307, 308]).toContain(response.status);

  return new URL(response.headers.get("location") || "");
}

describe("proxy config", () => {
  it("matcher is in exact parity with PROTECTED_PAGES (two-way)", () => {
    // Next's proxy config analysis requires a static matcher literal, so
    // parity with the guard list cannot be derived in code — this test is
    // the drift guard: adding a page to PROTECTED_PAGES without extending
    // the matcher (or vice versa) fails here.
    // API matchers (the frozen contract gate plus the demo write gate) and
    // the public /u/<token> rate-limit matcher are deliberately outside the
    // page-parity check. "/login" is the one deliberate page extra — not a
    // protected page, but the demo login-form gate needs the proxy to run
    // there (pinned right below); production passes it straight through.
    const pagePatterns = config.matcher.filter(
      (pattern) =>
        !pattern.startsWith("/api/") &&
        pattern !== "/login" &&
        pattern !== "/u/:path*",
    );

    expect(pagePatterns).toEqual([
      "/",
      ...PROTECTED_PAGES.filter((page) => page !== "/").map(
        (page) => `${page}/:path*`,
      ),
    ]);
  });

  it("routes /login through the proxy for the demo login-form gate", () => {
    // The demo gate tests call proxy() directly, which bypasses the matcher
    // — without this pin, dropping "/login" from the literal would strand
    // demoLoginRedirect (it would never fire in a real deployment).
    expect(config.matcher).toContain("/login");
  });
});

describe("public pages", () => {
  it.each(["/login", "/auth/callback", "/login?next=%2F"])(
    "never guards %s",
    async (path) => {
      expectNext(await proxy(guardRequest(path)));
    },
  );

  it("never guards achievement artwork (anonymous /u/<token> visitors need it)", async () => {
    for (const entry of ACHIEVEMENTS) {
      expectNext(await proxy(guardRequest(entry.art)));
    }
  });
});

describe("page guard redirects", () => {
  it("sends unauthenticated / to a clean /login (bare-domain bounce omits ?next=)", async () => {
    const target = redirectTarget(await proxy(guardRequest("/")));

    expect(target.pathname).toBe("/login");
    expect(target.search).toBe("");
  });

  it.each(["/settings", "/wrapped", "/achievements", "/device"])(
    "sends unauthenticated %s to /login carrying ?next=",
    async (path) => {
      const target = redirectTarget(await proxy(guardRequest(path)));

      expect(target.pathname).toBe("/login");
      expect(target.searchParams.get("next")).toBe(path);
    },
  );

  it("preserves path AND query in ?next= (pairing user_code survives)", async () => {
    const device = redirectTarget(
      await proxy(guardRequest("/device?user_code=XXXX-YYYY")),
    );

    expect(device.searchParams.get("next")).toBe("/device?user_code=XXXX-YYYY");
  });
});

describe("page guard pass-through", () => {
  it("lets a session cookie through to protected pages", async () => {
    for (const path of ["/", "/settings", "/device?user_code=XXXX-YYYY"]) {
      expectNext(await proxy(guardRequest(path, sessionCookies)));
    }
  });

  it("fails closed on a garbage session cookie", async () => {
    const target = redirectTarget(
      await proxy(
        guardRequest("/settings", [
          { name: "sb-127-auth-token", value: "garbage" },
        ]),
      ),
    );

    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("next")).toBe("/settings");
  });
});

describe("public endpoint rate limits", () => {
  it("throttles pairing authorization per forwarded IP with Retry-After", async () => {
    const request = () =>
      new NextRequest(
        "http://localhost/api/functions/token-usage-device-flow-authorize",
        {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.50" },
        },
      );

    for (let index = 0; index < 10; index += 1) {
      expectNext(await proxy(request()));
    }
    const blocked = await proxy(request());

    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "Rate limit exceeded" });
    expect(blocked.headers.get("retry-after")).toBe("6");
    expect(blocked.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("dashboard API same-origin write gate", () => {
  const crossOriginHeaders: Array<Record<string, string>> = [
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
    { origin: "https://evil.example" },
    { origin: "not-a-url" },
  ];

  it.each(crossOriginHeaders)(
    "rejects cross-origin write headers %j",
    async (headers) => {
      const response = await proxy(
        guardRequest("/api/app/badge", sessionCookies, "POST", headers),
      );

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: "Cross-origin request blocked",
      });
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("allows same-origin writes and requests without browser fetch metadata", async () => {
    const allowedHeaders: Array<Record<string, string>> = [
      { "sec-fetch-site": "same-origin", origin: "http://localhost" },
      {},
    ];

    for (const headers of allowedHeaders) {
      expectNext(
        await proxy(
          guardRequest("/api/app/badge", sessionCookies, "POST", headers),
        ),
      );
    }
  });

  it("does not apply the write gate to reads or the frozen contract API", async () => {
    expectNext(
      await proxy(
        guardRequest("/api/app/badge", sessionCookies, "GET", {
          "sec-fetch-site": "cross-site",
        }),
      ),
    );
    expectNext(
      await proxy(
        guardRequest("/api/functions/token-usage-ingest", [], "POST", {
          "sec-fetch-site": "cross-site",
          origin: "https://evil.example",
        }),
      ),
    );
  });
});

describe("contract gate stays frozen under the page guard", () => {
  it("answers OPTIONS with the 204 preflight without any session", async () => {
    const response = await proxy(
      guardRequest("/api/functions/token-usage-ingest", [], "OPTIONS"),
    );

    // Direct NextResponse — not a next() pass-through.
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, OPTIONS",
    );
    expect(response.headers.get("access-control-max-age")).toBe("86400");
  });

  it("keeps the 405 envelope for non-GET/POST verbs", async () => {
    const response = await proxy(
      guardRequest(
        "/api/functions/token-usage-ingest",
        sessionCookies,
        "PATCH",
      ),
    );

    expect(response.status).toBe(405);
    expect(await response.json()).toEqual({ error: "Method not allowed" });
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("passes GET through without consulting the session", async () => {
    expectNext(
      await proxy(guardRequest("/api/functions/token-usage-public-config")),
    );
  });

  it("passes POST through without consulting the session", async () => {
    expectNext(await proxy(guardRequest("/api/functions/token-usage-ingest")));
  });
});
