import { useCallback, useEffect, useRef, useState } from "react";

import {
  normalizeContextHealth,
  type ContextHealthReport,
} from "../lib/context-health";
import { useTransport } from "../transport/transport-context";

const REFRESH_MS = 5 * 60_000;

interface CliRunResult {
  resolved: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export function useContextHealth(enabled: boolean) {
  const { invoke } = useTransport();
  const [report, setReport] = useState<ContextHealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const result = await invoke<CliRunResult>("run_cli", {
        args: ["doctor", "--context-health", "--json"],
      });

      if (!result.resolved)
        throw new Error(result.stderr || "doctor command unavailable");
      let payload: { context_health?: unknown } | null = null;

      try {
        payload = JSON.parse(result.stdout) as { context_health?: unknown };
      } catch (cause) {
        if (result.exitCode !== 0) {
          throw new Error(
            result.stderr ||
              result.stdout ||
              `doctor exited ${result.exitCode ?? "unknown"}`,
          );
        }
        throw cause;
      }
      const normalized = normalizeContextHealth(payload?.context_health);

      if (!normalized && result.exitCode !== 0) {
        throw new Error(
          result.stderr ||
            result.stdout ||
            `doctor exited ${result.exitCode ?? "unknown"}`,
        );
      }
      setReport(normalized);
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
      setReport(null);
      setError(null);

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

  return { report, loading, error, refresh };
}
