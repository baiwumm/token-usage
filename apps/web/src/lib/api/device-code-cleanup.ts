import { remove } from "./supabase-rest";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let lastCleanupAtMs = 0;
let inFlight: Promise<boolean> | null = null;

/** Best-effort expiry cleanup, throttled per warm serverless instance. */
export async function cleanupExpiredDeviceCodes({
  now = new Date(),
  force = false,
}: {
  now?: Date;
  force?: boolean;
} = {}): Promise<boolean> {
  const nowMs = now.getTime();

  if (!force && nowMs - lastCleanupAtMs < CLEANUP_INTERVAL_MS) return false;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    await remove("token_device_codes", [
      ["expires_at", "lt", now.toISOString()],
    ]);
    lastCleanupAtMs = nowMs;

    return true;
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

export function __resetDeviceCodeCleanupForTests(): void {
  lastCleanupAtMs = 0;
  inFlight = null;
}
