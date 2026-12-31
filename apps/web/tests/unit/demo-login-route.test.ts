import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  signInWithPassword: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: auth.createServerClient,
}));

import { GET } from "@/app/api/app/demo-login/route";

function request(path = "/api/app/demo-login"): Request {
  return new Request(`http://demo.localhost${path}`);
}

function location(response: Response): URL {
  expect([302, 307]).toContain(response.status);

  return new URL(response.headers.get("location") || "");
}

beforeEach(() => {
  process.env.TOKEN_USAGE_DEMO = "on";
  process.env.TOKEN_USAGE_DEMO_EMAIL = "demo@example.test";
  process.env.TOKEN_USAGE_DEMO_PASSWORD = "fake-demo-password";
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    "https://abcdefghijklmnopqrst.supabase.co";
  process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF = "abcdefghijklmnopqrst";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fake-publishable-key";
  auth.signInWithPassword.mockReset().mockResolvedValue({ error: null });
  auth.createServerClient
    .mockReset()
    .mockImplementation((_url, _key, options) => {
      options.cookies.setAll([
        { name: "sb-demo-auth", value: "fake-session", options: { path: "/" } },
      ]);

      return { auth: { signInWithPassword: auth.signInWithPassword } };
    });
});

afterEach(() => {
  delete process.env.TOKEN_USAGE_DEMO;
  delete process.env.TOKEN_USAGE_DEMO_EMAIL;
  delete process.env.TOKEN_USAGE_DEMO_PASSWORD;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF;
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
});

describe("demo-login route", () => {
  it("is inert on production deployments", async () => {
    delete process.env.TOKEN_USAGE_DEMO;

    expect((await GET(request())).status).toBe(404);
    expect(auth.createServerClient).not.toHaveBeenCalled();
  });

  it("redirects to the login error page when demo credentials are missing", async () => {
    delete process.env.TOKEN_USAGE_DEMO_PASSWORD;

    const target = location(await GET(request()));

    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("error")).toBe("demo_unavailable");
    expect(auth.createServerClient).not.toHaveBeenCalled();
  });

  it("refuses to sign in when the Supabase project ref does not match", async () => {
    process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF = "other-ref";

    const target = location(await GET(request()));

    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("error")).toBe("demo_unavailable");
    expect(auth.createServerClient).not.toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("signs in the shared account, keeps a safe next path and sets session cookies", async () => {
    const response = await GET(
      request("/api/app/demo-login?next=%2Fsessions%3Fsource%3Dcodex"),
    );
    const target = location(response);

    expect(target.pathname).toBe("/sessions");
    expect(target.searchParams.get("source")).toBe("codex");
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: "demo@example.test",
      password: "fake-demo-password",
    });
    expect(response.headers.get("set-cookie")).toContain(
      "sb-demo-auth=fake-session",
    );
  });

  it("rejects an external next URL and falls back to the dashboard", async () => {
    const target = location(
      await GET(
        request("/api/app/demo-login?next=https%3A%2F%2Fevil.example%2F"),
      ),
    );

    expect(target.pathname).toBe("/");
    expect(target.search).toBe("");
  });

  it.each([
    "//evil.example/",
    "/\\evil.example/",
    "/\t/evil.example/",
    "/foo/%2e%2e//evil.example/",
  ])("rejects ambiguous next path %j", async (candidate) => {
    const target = location(
      await GET(
        request(`/api/app/demo-login?next=${encodeURIComponent(candidate)}`),
      ),
    );

    expect(target.origin).toBe("http://demo.localhost");
    expect(target.pathname).toBe("/");
    expect(target.search).toBe("");
  });

  it("redirects auth failures to the login error page", async () => {
    auth.signInWithPassword.mockResolvedValue({
      error: { message: "invalid" },
    });

    const target = location(await GET(request()));

    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("error")).toBe("demo_unavailable");
  });
});
