// Contract-layer request gate (docs/cli-contract.md §1.2) + M2 page guard.
//
// Next 16's proxy convention (the successor of middleware) runs before
// routing. Two independent duties live here:
//
// 1. Contract gate (M1, behavior frozen): for every /api/functions/* request,
//    OPTIONS answers 204 with the CORS headers, and everything besides GET
//    and POST — HEAD included, matching the reference handlers' method checks
//    — gets the JSON 405 envelope. The gate never consults the session: CLI
//    traffic follows the contract's own auth rules.
// 2. Page guard (M2): protected pages redirect unauthenticated browsers to
//    /login, carrying the original path + query in ?next= (the pairing link's
//    ?user_code= must survive the hop — docs/requirements.md 路由约定,
//    2026-10-24 二次修订); a bare hit on the default destination / omits the
//    redundant parameter (its absence resolves to the same path). The
//    dashboard at / requires login; only /login, /auth/callback and the CLI
//    API are public and outside the guard.
// 3. Demo gate (2026-11-16, docs/demo-instance-plan.md §5): when the
//    deployment runs with TOKEN_USAGE_DEMO=on, every write verb under /api/**
//    answers 403 with one stable envelope, and anonymous page hits go straight
//    to /api/app/demo-login instead of the login form. /login itself is in
//    the matcher (the one non-protected extra) so the login-form redirect
//    below actually fires; the login page also renders a read-only note
//    instead of the form on demo builds (components/login/login-demo-note.tsx)
//    — the UI layer is what closes the ?error= bypass. Gating here — not in
//    each handler — keeps the frozen contract error codes untouched.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { authConfig } from "@/lib/auth/config";
import {
  LOGIN_PATH,
  loginPathFor,
  sanitizeNextPath,
} from "@/lib/auth/next-path";
import { CORS_HEADERS } from "@/lib/api/http";
import {
  consumeTokenBucket,
  publicRateLimitPolicy,
  requestRateLimitKey,
} from "@/lib/api/rate-limit";
import {
  DEMO_WRITE_ERROR,
  demoCredentials,
  demoMisconfiguration,
  isDemoInstance,
} from "@/lib/demo";

const CONTRACT_API_PREFIX = "/api/functions/";

// Demo mode: every /api/* write is denied by default. The demo sign-in route
// is the sole exception and is itself GET-only.
const API_PREFIX = "/api/";
const DEMO_LOGIN_PATH = "/api/app/demo-login";

function isWriteMethod(method: string): boolean {
  return method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
}

/**
 * Demo write gate (docs/demo-instance-plan.md §5). Null = the request may
 * proceed. Called from the contract branch too, because that branch returns
 * before the shared path below.
 */
function demoWriteResponse(
  method: string,
  pathname: string,
): NextResponse | null {
  if (!isDemoInstance()) return null;
  if (!isWriteMethod(method)) return null;
  if (pathname === DEMO_LOGIN_PATH) return null;
  if (!pathname.startsWith(API_PREFIX)) return null;

  return new NextResponse(JSON.stringify({ error: DEMO_WRITE_ERROR }), {
    status: 403,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function demoConfigurationResponse(pathname: string): NextResponse | null {
  // The login page is a static explanation surface and must remain reachable
  // when credentials/auth are missing; every data-bearing route fails closed.
  if (pathname === LOGIN_PATH) return null;
  if (!demoMisconfiguration()) return null;

  return new NextResponse(
    JSON.stringify({ error: "Demo instance misconfigured" }),
    {
      status: 500,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

// Protected pages per docs/requirements.md 范围表 (2026-10-24 二次修订):
// the dashboard IS / — everything except /login, /auth/callback and the CLI
// API requires login. /service-status was removed on 2026-11-07 (its self-
// check moved into the Settings · 设备 实例诊断 card).
//
// Exported for the route-guard test, which asserts config.matcher and this
// list stay in exact parity (the matcher below must remain a static literal —
// Next's proxy config analysis rejects computed values, so parity is enforced
// by the test, not by derivation).
export const PROTECTED_PAGES = [
  "/",
  "/sessions",
  "/projects",
  "/sync-runs",
  "/settings",
  "/wrapped",
  "/pricing",
  "/achievements",
  "/device",
];

function isProtectedPage(pathname: string): boolean {
  return PROTECTED_PAGES.some(
    (page) => pathname === page || pathname.startsWith(`${page}/`),
  );
}

function crossOriginResponse(request: NextRequest): NextResponse | null {
  if (!request.nextUrl.pathname.startsWith("/api/app/")) return null;
  if (!isWriteMethod(request.method)) return null;

  const fetchSite = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  let blocked = Boolean(fetchSite && fetchSite !== "same-origin");

  if (!blocked && origin) {
    try {
      blocked = new URL(origin).origin !== request.nextUrl.origin;
    } catch {
      blocked = true;
    }
  }
  if (!blocked) return null;

  return new NextResponse(
    JSON.stringify({ error: "Cross-origin request blocked" }),
    {
      status: 403,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

function rateLimitResponse(
  request: NextRequest,
  pathname: string,
  method: string,
  cors = false,
): NextResponse | null {
  const policy = publicRateLimitPolicy(pathname, method);

  if (!policy) return null;
  const identity = requestRateLimitKey(request);
  // Login query variants must share one bucket. Keep the existing public
  // endpoint keying unchanged, but isolate the two login entry points from it.
  const key =
    pathname === LOGIN_PATH || pathname === DEMO_LOGIN_PATH
      ? `${pathname}:${identity}`
      : identity;
  const result = consumeTokenBucket(key, policy);

  if (result.allowed) return null;

  return new NextResponse(JSON.stringify({ error: "Rate limit exceeded" }), {
    status: 429,
    headers: {
      ...(cors ? CORS_HEADERS : {}),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": String(result.retryAfterSeconds),
      "X-RateLimit-Remaining": String(result.remaining),
    },
  });
}

/**
 * The login page only consumes ?next= and ?error=. Collapse duplicate keys,
 * unknown tracking parameters and unsafe next values into one canonical
 * URL so request variants cannot multiply the sign-in entry surface.
 */
function canonicalLoginResponse(request: NextRequest): NextResponse | null {
  if (request.nextUrl.pathname !== LOGIN_PATH) return null;

  const { searchParams } = request.nextUrl;
  const canonical = request.nextUrl.clone();

  canonical.search = "";

  const next = sanitizeNextPath(searchParams.get("next"));

  if (next) {
    canonical.searchParams.set("next", next);
  }

  if (searchParams.has("error")) {
    canonical.searchParams.set(
      "error",
      (searchParams.get("error") ?? "").slice(0, 128),
    );
  }

  const current = request.nextUrl.pathname + request.nextUrl.search;
  const target = canonical.pathname + canonical.search;

  if (current === target) return null;

  const response = NextResponse.redirect(canonical, 307);

  response.headers.set("Cache-Control", "no-store");

  return response;
}

/**
 * Demo mode: the login form is not part of the demo and must stay unreachable
 * (2026-11-17). Its magic-link / recovery buttons hand arbitrary addresses to
 * the demo Supabase project's mailer — a free send-mail channel on a public
 * instance — and the shared account signs in server-side anyway. Visitors are
 * forwarded to /api/app/demo-login instead, carrying a ?next= when one is
 * present.
 *
 * This only fires where the matcher routes the proxy: "/login" is the one
 * non-protected matcher entry, kept in exact sync with the route-guard test.
 * The redirect cannot cover /login?error=… (demo-login's own failure target —
 * forwarding again would loop), so the form itself is closed at the UI layer:
 * on demo builds the login page renders login-demo-note instead of LoginBody.
 *
 * Two conditions keep this from turning into a redirect loop or a blank page:
 * `?error=` is the direct check above (demo-login's own failure target is
 * /login?error=…), and a demo deploy without credentials/auth config leaves
 * /login reachable because rendering its explanation is the only useful thing
 * left.
 */
function demoLoginRedirect(request: NextRequest): NextResponse | null {
  if (!isDemoInstance()) return null;

  const { pathname, searchParams } = request.nextUrl;

  if (pathname !== LOGIN_PATH) return null;
  if (searchParams.has("error")) return null;
  if (!demoCredentials() || !authConfig()) return null;

  const demoLogin = new URL(DEMO_LOGIN_PATH, request.nextUrl.origin);
  const next = searchParams.get("next");

  if (next) demoLogin.searchParams.set("next", next);

  return NextResponse.redirect(demoLogin);
}

export async function proxy(request: NextRequest) {
  const method = request.method.toUpperCase();
  const { pathname } = request.nextUrl;

  if (pathname.startsWith(CONTRACT_API_PREFIX)) {
    if (method === "OPTIONS") {
      return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
    }

    if (method !== "GET" && method !== "POST") {
      return new NextResponse(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const demoProblem = demoConfigurationResponse(pathname);

    if (demoProblem) return demoProblem;

    const blocked = demoWriteResponse(method, pathname);

    if (blocked) return blocked;

    const limited = rateLimitResponse(request, pathname, method, true);

    if (limited) return limited;

    return NextResponse.next();
  }

  const demoProblem = demoConfigurationResponse(pathname);

  if (demoProblem) return demoProblem;

  const demoBlocked = demoWriteResponse(method, pathname);

  if (demoBlocked) return demoBlocked;

  const crossOrigin = crossOriginResponse(request);

  if (crossOrigin) return crossOrigin;

  const limited = rateLimitResponse(request, pathname, method);

  if (limited) return limited;

  const canonicalLogin = canonicalLoginResponse(request);

  if (canonicalLogin) return canonicalLogin;

  const demoLogin = demoLoginRedirect(request);

  if (demoLogin) return demoLogin;

  if (!isProtectedPage(pathname)) return NextResponse.next();

  const config = authConfig();

  if (!config) {
    if (isDemoInstance()) {
      // A demo deploy without browser auth cannot sign anyone in; the sign-in
      // route falls back to /login?error=demo_unavailable, which explains the
      // state, instead of a raw 500 on every page.
      const demoLogin = new URL(DEMO_LOGIN_PATH, request.nextUrl.origin);

      demoLogin.searchParams.set("next", pathname + request.nextUrl.search);

      return NextResponse.redirect(demoLogin);
    }

    // Fail closed: a deployment without browser-auth configuration must not
    // expose the (empty) pages, but the contract gate above still runs.
    return new NextResponse(JSON.stringify({ error: "Auth not configured" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // Validation goes through Supabase Auth; a stale cookie session gets
  // refreshed here and the new cookies ride along on the response.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    if (isDemoInstance()) {
      // Demo visitors never see the login form: the shared account is signed
      // in server-side, so "open the demo" is one hop into the dashboard.
      const demoLogin = new URL(DEMO_LOGIN_PATH, request.nextUrl.origin);

      demoLogin.searchParams.set("next", pathname + request.nextUrl.search);

      return NextResponse.redirect(demoLogin);
    }

    // Bare-domain hits on the default destination bounce to a clean /login;
    // deep links keep their path + query riding ?next= (loginPathFor).
    const login = new URL(
      loginPathFor(pathname + request.nextUrl.search),
      request.nextUrl.origin,
    );

    return NextResponse.redirect(login);
  }

  return response;
}

export const config = {
  matcher: [
    "/api/:path*",
    "/u/:path*",
    "/",
    "/sessions/:path*",
    "/projects/:path*",
    "/sync-runs/:path*",
    "/settings/:path*",
    "/wrapped/:path*",
    "/pricing/:path*",
    "/achievements/:path*",
    "/device/:path*",
    // Not a protected page: production passes /login straight through (the
    // route-guard test carves it out of the parity check). The demo login-form
    // gate above needs the proxy to run here.
    "/login",
  ],
};
