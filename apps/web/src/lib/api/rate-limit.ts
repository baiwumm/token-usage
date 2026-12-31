export interface RateLimitPolicy {
  capacity: number;
  refillPerMinute: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  updatedAtMs: number;
}

const MAX_BUCKETS = 5000;
const buckets = new Map<string, Bucket>();

export function publicRateLimitPolicy(
  pathname: string,
  method: string,
): RateLimitPolicy | null {
  if (pathname === "/login" && (method === "GET" || method === "HEAD")) {
    return { capacity: 30, refillPerMinute: 30 };
  }
  if (
    pathname === "/api/app/demo-login" &&
    (method === "GET" || method === "HEAD")
  ) {
    return { capacity: 10, refillPerMinute: 10 };
  }
  if (
    pathname === "/api/functions/token-usage-device-flow-authorize" &&
    method === "POST"
  ) {
    return { capacity: 10, refillPerMinute: 10 };
  }
  if (pathname === "/api/badge" || pathname.startsWith("/api/badge/")) {
    return { capacity: 120, refillPerMinute: 120 };
  }
  if (pathname.startsWith("/u/")) {
    return { capacity: 60, refillPerMinute: 60 };
  }

  return null;
}

function touch(key: string, bucket: Bucket): void {
  buckets.delete(key);
  buckets.set(key, bucket);
  while (buckets.size > MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;

    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

/** In-process token bucket. Serverless instances keep independent buckets. */
export function consumeTokenBucket(
  key: string,
  policy: RateLimitPolicy,
  nowMs = Date.now(),
): RateLimitResult {
  const capacity = Math.max(1, policy.capacity);
  const refillPerMinute = Math.max(0, policy.refillPerMinute);
  const previous = buckets.get(key);
  const bucket: Bucket = previous
    ? { ...previous }
    : { tokens: capacity, updatedAtMs: nowMs };
  const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);

  bucket.tokens = Math.min(
    capacity,
    bucket.tokens + (elapsedMs / 60_000) * refillPerMinute,
  );
  bucket.updatedAtMs = nowMs;
  const allowed = bucket.tokens >= 1;

  if (allowed) bucket.tokens -= 1;
  touch(key, bucket);

  return {
    allowed,
    remaining: Math.floor(bucket.tokens),
    retryAfterSeconds: allowed
      ? 0
      : Math.max(
          1,
          Math.ceil(((1 - bucket.tokens) / Math.max(1, refillPerMinute)) * 60),
        ),
  };
}

export function requestRateLimitKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const first = forwarded.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();

  return first || realIp || "local";
}

export function __resetRateLimitForTests(): void {
  buckets.clear();
}
