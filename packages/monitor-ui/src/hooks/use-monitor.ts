// Polling hook for the monitor: reads the tracker files through the shell
// transport every 10 s (and on window focus), composes the snapshot, and
// pushes tray label updates. All files are read-only; the CLI stays the sole
// writer. Individual file failures degrade to null (missing/corrupt
// tolerated); the error phase is reserved for the bridge itself being unusable.

import type { TransportInvoke } from "../transport/types";

import { useCallback, useEffect, useRef, useState } from "react";

import { formatTokens } from "../lib/format-tokens";
import { ensurePricingOverlay } from "../lib/pricing";
import {
  buildMonitorSnapshot,
  DEFAULT_DASHBOARD_URL,
  isTooLargeError,
  type CliStatus,
  type MonitorSnapshot,
} from "../lib/monitor";
import { nextMonitorRefreshMs } from "../lib/monitor-polling";
import { periodLabel, type UsagePeriod } from "../lib/preferences";
import {
  parseProjectProfiles,
  type ProjectProfile,
} from "../lib/project-profiles";
import { useTransport } from "../transport/transport-context";

/** How long the manual-refresh spinner stays visible at minimum (ms). */
const MIN_REFRESH_MS = 400;
/** Web-edited project profiles refresh cadence (CLI round-trip, D10.1). */
const PROFILES_REFRESH_MS = 5 * 60_000;

/** Tray menu runs the CLI detached; Rust brackets it with these two events so
 * the window's action buttons follow along (pending spinner, then a re-read). */
const TRAY_CLI_START = "tray-cli-start";
const TRAY_CLI_DONE = "tray-cli-done";

interface InstanceConfig {
  baseUrl: string | null;
  dashboardUrl: string | null;
  machineId: string | null;
}

export interface CliRunOutcome {
  command: string;
  resolved: boolean;
  exitCode: number | null;
  outputTail: string;
}

type MonitorPhase =
  | { kind: "loading" }
  | { kind: "ready"; snapshot: MonitorSnapshot }
  | { kind: "error"; message: string };

async function readTrackerFile(
  invoke: TransportInvoke,
  relPath: string,
): Promise<string | null> {
  try {
    const result = await invoke<string | null>("read_tracker_file", {
      relPath,
    });

    return result ?? null;
  } catch {
    // Missing file, size cap, transient lock — degrade to "no data".
    return null;
  }
}

interface QueueRead {
  text: string | null;
  /** True on the capacity-wall tail view (whole file exceeded the 8 MiB cap). */
  partial: boolean;
  /** Whole-file byte size from the tail read (null on the whole read). */
  fileSizeBytes: number | null;
}

/**
 * queue.jsonl reader with the capacity-wall fallback (2026-11-15): the queue
 * is the last-wins reconcile baseline and grows forever, so once it passes
 * the 8 MiB whole-read cap the newest 2 MiB tail is aggregated instead and
 * the partial flag rides to the snapshot for the UI notice. The tail keeps
 * last-wins semantics inside its window (rows are newest-last, append order)
 * and carries the whole-file byte size so pending-byte math stays correct.
 */
async function readQueueFile(invoke: TransportInvoke): Promise<QueueRead> {
  let text: string | null;

  try {
    text =
      (await invoke<string | null>("read_tracker_file", {
        relPath: "queue.jsonl",
      })) ?? null;
  } catch (error) {
    if (!isTooLargeError(error)) {
      // Missing file, transient lock — degrade to "no data".
      return { text: null, partial: false, fileSizeBytes: null };
    }
    try {
      const tail = await invoke<{ text: string | null; fileSize: number }>(
        "read_tracker_tail",
        { relPath: "queue.jsonl" },
      );

      return {
        text: tail?.text ?? null,
        partial: true,
        fileSizeBytes:
          typeof tail?.fileSize === "number" ? tail.fileSize : null,
      };
    } catch {
      return { text: null, partial: false, fileSizeBytes: null };
    }
  }

  return { text, partial: false, fileSizeBytes: null };
}

async function readInstanceConfig(
  invoke: TransportInvoke,
): Promise<InstanceConfig | null> {
  try {
    return await invoke<InstanceConfig>("read_instance_config");
  } catch {
    return null;
  }
}

/**
 * `period` only feeds the tray's usage line (今日 / 近 7 天 / 近 30 天 / 总计),
 * which follows the same preference the header filter writes — the menu can
 * switch it without the window.
 */
/**
 * `formatKey` changes whenever a display-format preference changes; the tray
 * labels are plain strings outside React and must be pushed again immediately
 * instead of waiting for the next 10 s poll.
 */
export function useMonitor(period: UsagePeriod, formatKey = "") {
  const { invoke, listen, capabilities } = useTransport();
  const trayEnabled = capabilities.tray;
  const [phase, setPhase] = useState<MonitorPhase>({ kind: "loading" });
  const [machineId, setMachineId] = useState<string | null>(null);
  const [hostname, setHostname] = useState<string | null>(null);
  const [cli, setCli] = useState<CliStatus>({
    available: false,
    version: null,
  });
  /** True once the first `--version` probe settled — distinguishes "probing"
   * from "confirmed absent" so the pairing gate never flashes the wizard. */
  const [cliResolved, setCliResolved] = useState(false);
  const [runningCommand, setRunningCommand] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<CliRunOutcome | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** Web-edited project profiles (D10.1), keyed by project_key. Empty until
   * the first successful CLI read; never blocks the usage stack. */
  const [projectProfiles, setProjectProfiles] = useState<
    Map<string, ProjectProfile>
  >(() => new Map());
  // Snapshots embed the CLI status, so the ref is written in the same tick
  // as the probe resolves: a refresh() right after refreshCli() must not
  // compose a snapshot with the previous probe's answer.
  const cliRef = useRef<CliStatus>(cli);
  /** Last successful snapshot, for the immediate tray push on a period switch. */
  const snapshotRef = useRef<MonitorSnapshot | null>(null);
  // The period rides a ref (T3.14, audit 2026-12-01): refresh() used to
  // depend on it, so every period switch tore down the polling interval,
  // listeners and re-read all six tracker files — even though the snapshot
  // already carries every period.
  const periodRef = useRef(period);
  /** Monotonic guard: only the newest refresh may publish (T3.14). */
  const refreshSeq = useRef(0);

  const refreshCli = useCallback(async () => {
    let info: CliStatus;

    try {
      info = await invoke<CliStatus>("cli_info");
    } catch {
      info = { available: false, version: null };
    }
    cliRef.current = info;
    setCli(info);
    setCliResolved(true);
  }, [invoke]);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;

    try {
      const [queueRead, pause, queueState, syncLog, projectRepos, config] =
        await Promise.all([
          readQueueFile(invoke),
          readTrackerFile(invoke, "pause.flag.json"),
          readTrackerFile(invoke, "queue.state.json"),
          readTrackerFile(invoke, "logs/sync.log"),
          readTrackerFile(invoke, "project.repos.state.json"),
          readInstanceConfig(invoke),
        ]);
      const dashboardUrl =
        config?.dashboardUrl ?? config?.baseUrl ?? DEFAULT_DASHBOARD_URL;

      // Remote pricing overlay (docs/cli-contract.md §2.16): one public GET
      // per 24h in-memory TTL, fire-and-forget — the lib dedupes concurrent
      // refreshes and any failure keeps the bundled tables, so the monitor
      // cycle is never blocked by pricing.
      void ensurePricingOverlay({ baseUrl: config?.baseUrl ?? null });
      const snapshot = buildMonitorSnapshot(
        {
          queue: queueRead.text,
          pause,
          queueState,
          syncLog,
          projectRepos,
        },
        cliRef.current,
        dashboardUrl,
        Date.now(),
        {
          partial: queueRead.partial,
          fileSizeBytes: queueRead.fileSizeBytes,
        },
      );

      // A newer refresh superseded this one: do not publish a stale snapshot
      // or tray labels (T3.14).
      if (seq !== refreshSeq.current) return null;
      setMachineId(config?.machineId ?? null);
      snapshotRef.current = snapshot;
      setPhase({ kind: "ready", snapshot });
      if (trayEnabled)
        await pushTrayLabels(invoke, snapshot, periodRef.current);

      return snapshot;
    } catch (error) {
      if (seq !== refreshSeq.current) return null;
      setPhase({
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
      });

      return null;
    }
  }, [invoke, trayEnabled]);

  /** User-initiated refresh: same read path, plus a spinner flag the sync card
   * shows while the poller-triggered calls stay silent. A local read finishes
   * in a few ms, so the flag is held for a beat to stay perceptible. */
  const refreshNow = useCallback(async () => {
    const startedAt = Date.now();

    setRefreshing(true);
    try {
      await refresh();
    } finally {
      const remaining = MIN_REFRESH_MS - (Date.now() - startedAt);

      if (remaining > 0) {
        await new Promise<void>((resolve) =>
          window.setTimeout(resolve, remaining),
        );
      }
      setRefreshing(false);
    }
  }, [refresh]);

  const runCli = useCallback(
    async (command: string, args: string[] = []) => {
      setRunningCommand(command);
      try {
        const result = await invoke<{
          resolved: boolean;
          exitCode: number | null;
          stdout: string;
          stderr: string;
        }>("run_cli", { args: [command, ...args] });
        const outputTail = [result.stdout, result.stderr]
          .filter(Boolean)
          .join("\n")
          .trimEnd()
          .split(/\r?\n/)
          .slice(-8)
          .join("\n");

        setLastOutcome({
          command,
          resolved: result.resolved,
          exitCode: result.exitCode,
          outputTail: outputTail || (result.exitCode === 0 ? "完成" : "无输出"),
        });
        await refreshCli();
      } catch (error) {
        setLastOutcome({
          command,
          resolved: false,
          exitCode: null,
          outputTail: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setRunningCommand(null);
        await refresh();
      }
    },
    [invoke, refresh, refreshCli],
  );

  /**
   * Web-edited project profiles via the CLI bridge (contract §2.13): the CLI
   * holds the pairing credential, the desktop never touches the token file.
   * Runs on mount and every 5 minutes, silently degrades (unpaired, offline,
   * malformed stdout all keep the previous map), and shares the run_cli
   * allowlist's command string shape.
   */
  const refreshProfiles = useCallback(async () => {
    try {
      const result = await invoke<{
        resolved: boolean;
        exitCode: number | null;
        stdout: string;
        stderr: string;
      }>("run_cli", { args: ["project-profiles"] });

      if (result.resolved && result.exitCode === 0) {
        // Exit-code 0 is an authoritative read: an empty map now PUBLISHES,
        // so profiles deleted on the web actually disappear here (T3.14 —
        // the old `parsed.size > 0` guard made them immortal). An empty
        // stdout (older CLI quirk) still keeps the previous map.
        if (result.stdout.trim().length > 0) {
          setProjectProfiles(parseProjectProfiles(result.stdout));
        }
      }
    } catch {
      // Unpaired machine, CLI missing, or an older CLI without the
      // subcommand — profiles stay as-is (queue keys drive the UI).
    }
  }, [invoke]);

  useEffect(() => {
    void refreshCli();
    void refresh();
    void invoke<{ hostname: string | null }>("tracker_paths")
      .then((paths) => setHostname(paths.hostname))
      .catch(() => setHostname(null));
    void refreshProfiles();
    let disposed = false;
    let timer: number | undefined;
    const schedule = () => {
      if (disposed) return;
      const delay = nextMonitorRefreshMs(document.visibilityState, trayEnabled);

      if (delay === null) return;
      timer = window.setTimeout(() => {
        if (disposed) return;
        void refresh().finally(schedule);
      }, delay);
    };
    const profilesTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshProfiles();
    }, PROFILES_REFRESH_MS);
    const onVisibilityChange = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") {
        void refresh();
        void refreshProfiles();
      }
      schedule();
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearInterval(profilesTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [invoke, refresh, refreshCli, refreshProfiles, trayEnabled]);

  // A tray period switch must land on the tray immediately instead of waiting
  // for the next poll (the menu may be reopened right away).
  useEffect(() => {
    const snapshot = snapshotRef.current;

    if (trayEnabled && snapshot !== null) {
      void pushTrayLabels(invoke, snapshot, period);
    }
  }, [formatKey, invoke, period, trayEnabled]);

  // Tray action mirror: the menu spawns tokenusage in the Rust process, so the
  // window has no idea a run started — these events flip the action card into
  // its pending state and re-read the tracker files when the child exits.
  // The viewer has no tray pushing events into the page: no `listen` (or the
  // capability off) simply skips the subscription.
  useEffect(() => {
    if (!listen || !trayEnabled) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const track = (pending: Promise<() => void>) => {
      void pending
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => undefined);
    };

    track(
      listen<{ command: string }>(TRAY_CLI_START, (event) => {
        setRunningCommand(event.command);
      }),
    );
    track(
      listen<{ command: string; exitCode: number | null }>(
        TRAY_CLI_DONE,
        () => {
          setRunningCommand(null);
          void refreshCli();
          void refresh();
        },
      ),
    );

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, [listen, refresh, refreshCli, trayEnabled]);

  return {
    phase,
    machineId,
    hostname,
    cli,
    cliResolved,
    runningCommand,
    lastOutcome,
    refreshing,
    projectProfiles,
    refresh,
    refreshCli,
    refreshNow,
    runCli,
  };
}

function periodWindow(snapshot: MonitorSnapshot, period: UsagePeriod) {
  if (period === "today") return snapshot.today;
  if (period === "7d") return snapshot.week;
  if (period === "30d") return snapshot.month;

  return snapshot.all;
}

async function pushTrayLabels(
  invoke: TransportInvoke,
  snapshot: MonitorSnapshot,
  period: UsagePeriod,
): Promise<void> {
  const window = periodWindow(snapshot, period);

  try {
    await invoke("update_tray", {
      labels: {
        metric: `${periodLabel(period)} tokens：${formatTokens(window.totalTokens)}`,
        status: `采集：${snapshot.paused ? "已暂停" : "正常"}（${formatTokens(snapshot.week.totalTokens)} / 7 天）`,
        pauseAction: snapshot.paused ? "恢复采集" : "暂停采集",
        // The tray menu's check marks follow the same preference.
        period,
        paused: snapshot.paused,
      },
    });
  } catch {
    // Tray label updates are cosmetic — never block the monitor on them.
  }
}
