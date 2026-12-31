import { describe, expect, it } from "vitest";

import {
  __resetRateLimitForTests,
  consumeTokenBucket,
  publicRateLimitPolicy,
  requestRateLimitKey,
} from "@/lib/api/rate-limit";

describe("publicRateLimitPolicy", () => {
  it("covers pairing, badge, public usage pages and login entry points", () => {
    expect(
      publicRateLimitPolicy(
        "/api/functions/token-usage-device-flow-authorize",
        "POST",
      ),
    ).toEqual({
      capacity: 10,
      refillPerMinute: 10,
    });
    expect(publicRateLimitPolicy("/api/badge/data", "GET")).toEqual({
      capacity: 120,
      refillPerMinute: 120,
    });
    expect(publicRateLimitPolicy("/u/token", "GET")).toEqual({
      capacity: 60,
      refillPerMinute: 60,
    });
    expect(publicRateLimitPolicy("/login", "GET")).toEqual({
      capacity: 30,
      refillPerMinute: 30,
    });
    expect(publicRateLimitPolicy("/login", "HEAD")).toEqual({
      capacity: 30,
      refillPerMinute: 30,
    });
    expect(publicRateLimitPolicy("/api/app/demo-login", "GET")).toEqual({
      capacity: 10,
      refillPerMinute: 10,
    });
    expect(publicRateLimitPolicy("/api/app/demo-login", "HEAD")).toEqual({
      capacity: 10,
      refillPerMinute: 10,
    });
    expect(publicRateLimitPolicy("/login", "POST")).toBeNull();
    expect(publicRateLimitPolicy("/api/app/demo-login", "POST")).toBeNull();
    expect(
      publicRateLimitPolicy("/api/functions/token-usage-public-config", "GET"),
    ).toBeNull();
    expect(publicRateLimitPolicy("/api/app/pricing", "GET")).toBeNull();
  });
});

describe("consumeTokenBucket", () => {
  it("allows the burst, rejects the next request, then refills continuously", () => {
    __resetRateLimitForTests();
    const policy = { capacity: 2, refillPerMinute: 2 };
    const start = Date.parse("2026-12-02T12:00:00.000Z");

    expect(consumeTokenBucket("ip", policy, start).allowed).toBe(true);
    expect(consumeTokenBucket("ip", policy, start).allowed).toBe(true);
    const blocked = consumeTokenBucket("ip", policy, start);

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(30);
    expect(consumeTokenBucket("ip", policy, start + 30_000).allowed).toBe(true);
  });

  it("keeps independent buckets per key", () => {
    __resetRateLimitForTests();
    const policy = { capacity: 1, refillPerMinute: 1 };
    const now = Date.parse("2026-12-02T12:00:00.000Z");

    expect(consumeTokenBucket("a", policy, now).allowed).toBe(true);
    expect(consumeTokenBucket("a", policy, now).allowed).toBe(false);
    expect(consumeTokenBucket("b", policy, now).allowed).toBe(true);
  });
});

describe("requestRateLimitKey", () => {
  it("uses the first forwarded IP, then x-real-ip, then a local fallback", () => {
    expect(
      requestRateLimitKey(
        new Request("http://localhost", {
          headers: { "x-forwarded-for": "203.0.113.1, 10.0.0.1" },
        }),
      ),
    ).toBe("203.0.113.1");
    expect(
      requestRateLimitKey(
        new Request("http://localhost", {
          headers: { "x-real-ip": "203.0.113.2" },
        }),
      ),
    ).toBe("203.0.113.2");
    expect(requestRateLimitKey(new Request("http://localhost"))).toBe("local");
  });
});
