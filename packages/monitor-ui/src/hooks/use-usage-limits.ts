import { useCallback, useEffect, useRef, useState } from "react";

import {
  limitSamples,
  normalizeUsageLimits,
  type LimitSample,
  type NormalizedLimitProvider,
  type UsageLimitsPayload,
} from "../lib/limit-pace";
import { useTransport } from "../transport/transport-context";

const REFRESH_MS = 5 * 60_000;

interface CliRunResult {
  resolved: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export function useUsageLimits(enabled: boolean) {
  const { invoke } = useTransport();
  const [providers, setProviders] = useState<NormalizedLimitProvider[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const samplesRef = useRef<Record<string, LimitSample>>({});
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const result = await invoke<CliRunResult>("run_cli", {
        args: ["status", "--limits", "--json"],
      });

      if (!result.resolved || result.exitCode !== 0) {
        throw new Error(
          result.stderr ||
            result.stdout ||
            `status exited ${result.exitCode ?? "unknown"}`,
        );
      }
      const payload = JSON.parse(result.stdout) as UsageLimitsPayload;
      const nowMs = Date.now();

      setProviders(normalizeUsageLimits(payload, samplesRef.current, nowMs));
      samplesRef.current = limitSamples(payload, nowMs);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [enabled, invoke]);

  useEffect(() => {
    if (!enabled) {
      setProviders([]);
      setError(null);
      samplesRef.current = {};

      return;
    }
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, refresh]);

  return { providers, loading, error, refresh };
}
