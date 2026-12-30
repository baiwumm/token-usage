// Demo instance flag (docs/demo-instance-plan.md §5/§10).
//
// The demo gates must be inert unless TOKEN_USAGE_DEMO=on — production
// deployments never set the variable, so a missing or misspelled flag has to
// read as "off". The boot-time sanity check (demoMisconfiguration) is what the
// proxy answers 500 with on data-bearing routes, so its failure modes —
// dashboard URL aimed at the production instance (decision #19 isolation) and
// the shared account missing — need pinning too.

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { demoMisconfiguration, isDemoInstance } from "@/lib/demo";

beforeEach(() => {
  process.env.TOKEN_USAGE_DEMO = "on";
  process.env.TOKEN_USAGE_DEMO_EMAIL = "demo@example.test";
  process.env.TOKEN_USAGE_DEMO_PASSWORD = "fake-demo-password";
  process.env.TOKEN_USAGE_DASHBOARD_URL = "https://demo.token-usage.test";
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    "https://abcdefghijklmnopqrst.supabase.co";
  process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF = "abcdefghijklmnopqrst";
});

afterEach(() => {
  delete process.env.TOKEN_USAGE_DEMO;
  delete process.env.TOKEN_USAGE_DEMO_EMAIL;
  delete process.env.TOKEN_USAGE_DEMO_PASSWORD;
  delete process.env.TOKEN_USAGE_DASHBOARD_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF;
});

describe("isDemoInstance", () => {
  it("is on only with the exact TOKEN_USAGE_DEMO=on value", () => {
    expect(isDemoInstance()).toBe(true);

    process.env.TOKEN_USAGE_DEMO = "1";
    expect(isDemoInstance()).toBe(false);

    process.env.TOKEN_USAGE_DEMO = "ON";
    expect(isDemoInstance()).toBe(false);
  });

  it("defaults to off when the flag is absent", () => {
    delete process.env.TOKEN_USAGE_DEMO;

    expect(isDemoInstance()).toBe(false);
  });
});

describe("demoMisconfiguration", () => {
  it("accepts a well-formed demo deployment", () => {
    expect(demoMisconfiguration()).toBeNull();
  });

  it("is inert when the demo flag is off (production env mistakes stay quiet)", () => {
    delete process.env.TOKEN_USAGE_DEMO;
    process.env.TOKEN_USAGE_DASHBOARD_URL = "https://app.token-usage.cc";

    expect(demoMisconfiguration()).toBeNull();
  });

  it("rejects a dashboard URL aimed at the production instance", () => {
    process.env.TOKEN_USAGE_DASHBOARD_URL = "https://app.token-usage.cc";

    expect(demoMisconfiguration()).toContain("app.token-usage.cc");
  });

  it("requires the shared demo account credentials", () => {
    delete process.env.TOKEN_USAGE_DEMO_EMAIL;
    delete process.env.TOKEN_USAGE_DEMO_PASSWORD;

    expect(demoMisconfiguration()).toBeTruthy();
  });

  it("requires an explicit demo Supabase project ref", () => {
    delete process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF;

    expect(demoMisconfiguration()).toContain(
      "TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF",
    );
  });

  it("rejects a Supabase project ref mismatch before any data access", () => {
    process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF = "other-ref";

    expect(demoMisconfiguration()).toContain("project mismatch");
  });

  it("rejects non-hosted Supabase URLs because their project identity is opaque", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.example.test";

    expect(demoMisconfiguration()).toContain(
      "hosted HTTPS Supabase project URL",
    );
  });

  it.each(["http", "ftp"])(
    "rejects %s Supabase URLs before credentials can cross the network",
    (protocol) => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = `${protocol}://abcdefghijklmnopqrst.supabase.co`;

      expect(demoMisconfiguration()).toContain("hosted HTTPS Supabase");
    },
  );

  it("uses the same legacy SUPABASE_URL fallback as the server clients", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.SUPABASE_URL = "https://abcdefghijklmnopqrst.supabase.co";

    expect(demoMisconfiguration()).toBeNull();
  });
});
