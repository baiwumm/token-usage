import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
}));

vi.mock("@/lib/auth/config", () => ({
  authConfig: () => ({
    url: "http://fake-auth.test",
    publishableKey: "fake-publishable-key",
  }),
}));

const routes = import.meta.glob("../../src/app/api/app/**/route.ts", {
  eager: true,
}) as Record<string, Record<string, unknown>>;

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type RouteCase = {
  name: string;
  run: () => Promise<Response>;
};

function routeCases(): RouteCase[] {
  const cases: RouteCase[] = [];

  for (const [file, module] of Object.entries(routes)) {
    if (file.endsWith("/demo-login/route.ts")) continue;

    for (const method of HTTP_METHODS) {
      const handler = module[method];

      if (typeof handler !== "function") continue;

      cases.push({
        name: `${method} ${file.replace("../../src/app/api/app/", "")}`,
        run: async () => {
          const request = new NextRequest(
            `http://localhost/api/app/${method.toLowerCase()}`,
            {
              method,
            },
          );

          return (
            handler as (
              request: NextRequest,
              context: { params: Promise<{ id: string }> },
            ) => Promise<Response>
          )(request, {
            params: Promise.resolve({
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            }),
          });
        },
      });
    }
  }

  return cases;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake-auth.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fake-publishable-key";
});

describe("anonymous /api/app access", () => {
  const cases = routeCases();

  it("discovers every protected app route", () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });

  it.each(cases)("$name returns 401 without a session", async ({ run }) => {
    const response = await run();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
