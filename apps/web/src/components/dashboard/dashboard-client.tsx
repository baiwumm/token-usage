"use client";

// Dashboard at / (docs/ui-spec.md 仪表盘, M5.5 official core). Data comes from
// the frozen Dashboard-face contract endpoints with the browser session JWT
// (dual principal, §1.4) — never a browser→Supabase table connection. Filters
// live in the URL; changing them refetches data in place: cards keep their
// previous content under a blurred spinner overlay instead of collapsing into
// a full-page skeleton.
//
// Composition: this file owns auth bootstrap, the seven load slots, URL filter
// state and every handler; filter-bar.tsx renders the controls, dashboard-body
// .tsx the card stack, and the section files own one slot each.

import type { DetailRow, DetailView } from "./detail-table";
import type { Filters } from "./filters";
import type { TrendMode } from "./trend-panel";
import type { AchievementsPayload } from "@/lib/achievements/types";

import { toast } from "@heroui/react";
import { parseDate } from "@internationalized/date";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { CostAnalysisModal } from "./cost-dialog";
import { DashboardBody } from "./dashboard-body";
import { DashboardFilterBar } from "./filter-bar";
import { buildDetailRows } from "./detail-rows";
import { canonicalSourceRows, peakDay } from "./aggregate";
import {
  dashboardFilterCacheKey,
  dashboardUserCacheKey,
  readDashboardCache,
  writeDashboardCache,
  type DashboardPayloads,
} from "./dashboard-data-cache";
import {
  canReuseDashboardAchievements,
  shouldInvalidateDashboardAchievements,
  type DashboardAchievementReuseKey,
} from "./dashboard-achievement-reuse";
import { parseFilters, serializeFilters } from "./filters";
import { buildShareInput } from "./share-input";
import { isCompleteDashboardLoad } from "./dashboard-load-outcome";

import { useProfile } from "@/lib/auth/profile";
import { useSessionBootstrap } from "@/lib/auth/session-bootstrap";
import { StaleDataBanner } from "@/components/stale-data-banner";
import {
  fetchAchievementsShared,
  getAchievementsSharedGeneration,
  invalidateAchievementsShared,
  isUnauthorized as isAchievementsUnauthorized,
} from "@/lib/achievements/api";
import { DASHBOARD_COPY } from "@/lib/copy/dashboard";
import { useLocale } from "@/lib/copy/locale";
import { formatMessage } from "@/lib/copy/message";
import {
  DashboardApiError,
  fetchDaily,
  fetchDashboard,
  fetchDataVersion,
  fetchHeatmap,
  fetchHourly,
  fetchModelBreakdown,
  fetchMonthly,
  fetchSummary,
  exportUsage,
  type AccountSummary,
  type DashboardPayload,
  type HeatmapPayload,
  type HourlyPoint,
  type ModelBreakdownSource,
  type MonthlyPoint,
  type SeriesPoint,
  type UsageExportFormat,
  type UsageExportGranularity,
} from "@/lib/dashboard/api";
import {
  browserTimezone,
  dayKeyInTz,
  rangeForSelection,
  tzLabel,
  type DashboardRange,
} from "@/lib/dashboard/ranges";
import { useUrlFilters } from "@/lib/dashboard/url-filters";
import { useFormat } from "@/lib/format/format";
import { loadable, type Loadable } from "@/lib/loadable";
import { useBudgetStore } from "@/stores/budget-store";
import { useRefreshPreferencesStore } from "@/stores/refresh-preferences-store";

const AUTO_REFRESH_COOLDOWN_MS = 60_000;

/** Shared empty map so the source options keep a stable identity. */
const EMPTY_SOURCE_ROWS: ReadonlyMap<string, string> = new Map();

function shiftDay(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function previousRange(
  range: DashboardRange,
): { fromDay: string; toDay: string } | null {
  const days =
    Math.round(
      (Date.parse(`${range.toDay}T00:00:00Z`) -
        Date.parse(`${range.fromDay}T00:00:00Z`)) /
        86_400_000,
    ) + 1;

  if (days <= 0 || days > 3660) return null;

  return {
    fromDay: shiftDay(range.fromDay, -days),
    toDay: shiftDay(range.fromDay, -1),
  };
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof DashboardApiError && error.status === 401;
}

export function DashboardClient() {
  const router = useRouter();
  const [locale] = useLocale();
  const copy = DASHBOARD_COPY[locale];
  const {
    formatDate,
    formatMonth,
    formatNumber,
    formatTokens,
    formatCost,
    formatPercent,
  } = useFormat();
  const { profile } = useProfile();

  const refreshOnVisible = useRefreshPreferencesStore(
    (state) => state.refreshOnVisible,
  );
  const refreshIntervalMinutes = useRefreshPreferencesStore(
    (state) => state.intervalMinutes,
  );

  const { accessToken, redirectToLogin } = useSessionBootstrap("/");

  const [filters, applyFilters] = useUrlFilters<Filters>({
    basePath: "/",
    parse: parseFilters,
    serialize: serializeFilters,
  });

  const [summaryState, setSummaryState] =
    useState<Loadable<AccountSummary>>(loadable);
  const [previousSummary, setPreviousSummary] = useState<AccountSummary | null>(
    null,
  );
  const [dashboardState, setDashboardState] =
    useState<Loadable<DashboardPayload>>(loadable);
  const [dailyState, setDailyState] =
    useState<Loadable<SeriesPoint[]>>(loadable);
  const [monthlyState, setMonthlyState] =
    useState<Loadable<MonthlyPoint[]>>(loadable);
  const [heatmapState, setHeatmapState] =
    useState<Loadable<HeatmapPayload>>(loadable);
  const [breakdownState, setBreakdownState] =
    useState<Loadable<ModelBreakdownSource[]>>(loadable);
  const [hourlyState, setHourlyState] =
    useState<Loadable<HourlyPoint[]>>(loadable);
  const [achievementState, setAchievementState] =
    useState<Loadable<AchievementsPayload>>(loadable);

  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [hourlyRefreshing, setHourlyRefreshing] = useState(false);
  const [trendMode, setTrendMode] = useState<TrendMode>("daily");
  const [detailView, setDetailView] = useState<DetailView>("daily");
  const [hourlyDay, setHourlyDay] = useState("");
  const [hourlyRefresh, setHourlyRefresh] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [costOpen, setCostOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const timezone = filters.tz || browserTimezone();
  const range = useMemo(
    () => rangeForSelection(filters.range, timezone, filters.from, filters.to),
    [filters.range, filters.from, filters.to, timezone],
  );
  const rangePickerMax = useMemo(
    () => parseDate(dayKeyInTz(new Date(), timezone)),
    [timezone],
  );
  const rowFilter = useMemo(
    () => ({ sources: filters.sources }),
    [filters.sources],
  );

  useEffect(() => {
    setTrendMode(filters.range === "all" ? "monthly" : "daily");
  }, [filters.range]);

  useEffect(() => {
    setHourlyDay("");
  }, [timezone]);

  // Run id for loadAll: switching range/filters starts a new run while the
  // old one may still be in flight; late responses of a superseded run must
  // never overwrite the newer run's state.
  const loadSeq = useRef(0);
  // Seq of the manual (non-silent) run currently in flight, 0 when none.
  // A scheduled/visibility refresh must not supersede it: the data-version
  // gate's cache-hit branch would hydrate stale payloads and discard the
  // manual run's seven responses, defeating the forced refresh.
  const manualSeq = useRef(0);
  // One run owns one abort scope. Filter changes invalidate late responses
  // through loadSeq below; aborting also stops the superseded requests from
  // consuming network and database work after they stopped being useful.
  const loadController = useRef<AbortController | null>(null);
  // Start time of the latest run — the visibility-refresh cooldown baseline.
  const lastAttemptAt = useRef(0);
  // Consumed by the hourly fetch: auto refreshes skip its panel overlay.
  const hourlySilentRef = useRef(false);
  const achievementPayloadRef = useRef<AchievementsPayload | null>(null);
  const achievementReuseKeyRef = useRef<DashboardAchievementReuseKey | null>(
    null,
  );

  const loadAll = useCallback(
    async (token: string, options?: { silent?: boolean; force?: boolean }) => {
      // Keep the previous payloads mounted: only show the initial-load
      // skeleton; refreshes overlay the existing cards instead. Each slot
      // settles into place as its own response arrives, so one slow request
      // (the heatmap's 52 weeks) no longer holds the other cards back.
      // Silent runs (timer / visibility) update in place without the blur.
      const silent = options?.silent === true;

      // Skip (without touching loadSeq) while a manual refresh is in flight.
      if (silent && manualSeq.current !== 0) return;

      if (!silent) setRefreshing(true);
      lastAttemptAt.current = Date.now();
      const seq = ++loadSeq.current;

      loadController.current?.abort();

      const controller = new AbortController();

      loadController.current = controller;
      const { signal } = controller;

      if (!silent) manualSeq.current = seq;

      // Clear only this run's marker; a newer manual run has already
      // overwritten it with its own seq.
      const clearManual = () => {
        if (!silent && manualSeq.current === seq) manualSeq.current = 0;
      };

      // Data-version gate (2026-11-01 operator plan): one cheap version read
      // replaces the seven heavy fetches whenever no non-empty sync run has
      // landed since the cached load. Manual refresh forces past the gate
      // (covers the reconcile/replay blind spot); every gate failure fails
      // open into the normal fetches.
      const userKey = dashboardUserCacheKey(token);
      const filterKey = dashboardFilterCacheKey(
        {
          range: filters.range,
          from: filters.from,
          to: filters.to,
          deviceId: filters.deviceId,
          sources: filters.sources,
        },
        timezone,
      );
      const beforeVersion = await fetchDataVersion(signal).catch(() => null);

      if (loadSeq.current !== seq || signal.aborted) {
        clearManual();

        return;
      }

      if (!options?.force && beforeVersion != null) {
        const cached = readDashboardCache(
          userKey,
          filterKey,
          beforeVersion,
          undefined,
          getAchievementsSharedGeneration(),
        );

        if (cached) {
          setSummaryState({ status: "ready", data: cached.summary });
          setDashboardState({ status: "ready", data: cached.dashboard });
          setDailyState({ status: "ready", data: cached.daily });
          setMonthlyState({ status: "ready", data: cached.monthly });
          setHeatmapState({ status: "ready", data: cached.heatmap });
          setBreakdownState({ status: "ready", data: cached.breakdown });
          setAchievementState({ status: "ready", data: cached.achievements });
          achievementPayloadRef.current = cached.achievements;
          achievementReuseKeyRef.current = {
            timezone,
            version: beforeVersion,
            generation: getAchievementsSharedGeneration(),
          };
          setRefreshFailed(false);
          setRefreshing(false);
          setLastUpdatedAt(Date.now());
          clearManual();

          return;
        }
      }

      const previous = previousRange(range);

      if (previous) {
        void fetchSummary(token, {
          fromDay: previous.fromDay,
          toDay: previous.toDay,
          tz: timezone,
          deviceId: filters.deviceId || null,
          ...rowFilter,
          signal,
        })
          .then((value) => {
            if (loadSeq.current === seq) setPreviousSummary(value);
          })
          .catch(() => {
            if (loadSeq.current === seq) setPreviousSummary(null);
          });
      } else {
        setPreviousSummary(null);
      }

      let pending = 7;
      let succeeded = 0;
      let redirected = false;
      const collected = {} as Partial<DashboardPayloads>;
      let collectedAchievementGeneration: number | null = null;

      const finishOne = () => {
        if (loadSeq.current !== seq) return;
        if (--pending > 0) return;
        clearManual();
        setRefreshing(false);
        const complete = isCompleteDashboardLoad(succeeded, 7);

        setRefreshFailed(!complete);
        if (complete) setLastUpdatedAt(Date.now());
        // The version was read before any data request started. If a sync
        // lands mid-flight, the next reload observes a newer version and misses
        // this entry; labelling it with a post-fetch version would instead
        // serve a mixed snapshot forever.
        if (
          !complete ||
          beforeVersion == null ||
          collectedAchievementGeneration == null
        ) {
          return;
        }
        writeDashboardCache(
          userKey,
          filterKey,
          beforeVersion,
          collected as DashboardPayloads,
          undefined,
          collectedAchievementGeneration,
        );
      };

      const slot = <T,>(
        request: Promise<T>,
        setState: Dispatch<SetStateAction<Loadable<T>>>,
        select: (value: T) => T = (value) => value,
        stash?: (value: T) => void,
      ) => {
        void request.then(
          (value) => {
            if (loadSeq.current !== seq) return;
            const selected = select(value);

            stash?.(selected);
            succeeded += 1;
            setState({ status: "ready", data: selected });
            finishOne();
          },
          (reason: unknown) => {
            if (loadSeq.current !== seq) return;
            if (isUnauthorized(reason)) {
              if (!redirected) {
                redirected = true;
                redirectToLogin();
              }
            } else {
              // A failed refresh keeps the previous data on screen; only an
              // empty slot (no data yet) falls through to the error state.
              setState((previous) =>
                previous.data != null
                  ? previous
                  : { status: "error", data: null },
              );
            }
            finishOne();
          },
        );
      };

      slot(
        fetchSummary(token, {
          fromDay: range.fromDay,
          toDay: range.toDay,
          tz: timezone,
          deviceId: filters.deviceId || null,
          ...rowFilter,
          signal,
        }),
        setSummaryState,
        undefined,
        (value) => {
          collected.summary = value;
        },
      );
      slot(
        fetchDashboard(token, {
          fromIso: range.fromIso,
          toIso: range.toIso,
          tz: timezone,
          rangeKey: filters.range,
          ...rowFilter,
          signal,
        }),
        setDashboardState,
        undefined,
        (value) => {
          collected.dashboard = value;
        },
      );
      slot(
        fetchDaily(token, {
          fromDay: range.fromDay,
          toDay: range.toDay,
          tz: timezone,
          deviceId: filters.deviceId || null,
          ...rowFilter,
          signal,
        }).then((point) => point.data),
        setDailyState,
        undefined,
        (value) => {
          collected.daily = value;
        },
      );
      slot(
        fetchMonthly(token, {
          fromDay: range.fromDay,
          toDay: range.toDay,
          deviceId: filters.deviceId || null,
          ...rowFilter,
          signal,
        }).then((point) => point.data),
        setMonthlyState,
        undefined,
        (value) => {
          collected.monthly = value;
        },
      );
      slot(
        fetchHeatmap(token, {
          weeks: 52,
          toDay: range.toDay,
          tz: timezone,
          deviceId: filters.deviceId || null,
          ...rowFilter,
          signal,
        }),
        setHeatmapState,
        undefined,
        (value) => {
          collected.heatmap = value;
        },
      );
      slot(
        fetchModelBreakdown(token, {
          fromDay: range.fromDay,
          toDay: range.toDay,
          tz: timezone,
          deviceId: filters.deviceId || null,
          ...rowFilter,
          signal,
        }).then((payload) => payload.sources),
        setBreakdownState,
        undefined,
        (value) => {
          collected.breakdown = value;
        },
      );
      // Achievements are all-time and independent of range/device/source.
      // Reuse the loaded payload while timezone, data version and shared-cache
      // generation are unchanged; a seen-water mark invalidates the generation
      // and therefore forces a real refetch on the next dashboard load.
      const loadedAchievementKey = achievementReuseKeyRef.current;

      if (
        shouldInvalidateDashboardAchievements(loadedAchievementKey, {
          force: options?.force === true,
          version: beforeVersion,
        })
      ) {
        invalidateAchievementsShared();
      }

      const reuseAchievements = canReuseDashboardAchievements(
        loadedAchievementKey,
        {
          force: options?.force === true,
          hasPayload: achievementPayloadRef.current != null,
          generation: getAchievementsSharedGeneration(),
          timezone,
          version: beforeVersion,
        },
      );

      if (reuseAchievements) {
        collectedAchievementGeneration =
          achievementReuseKeyRef.current?.generation ?? null;
        slot(
          Promise.resolve(achievementPayloadRef.current!),
          setAchievementState,
          undefined,
          (value) => {
            collected.achievements = value;
          },
        );
      } else {
        const requestGeneration = getAchievementsSharedGeneration();

        slot(
          fetchAchievementsShared({ tz: timezone })
            .then((value) => {
              if (
                loadSeq.current === seq &&
                requestGeneration === getAchievementsSharedGeneration()
              ) {
                achievementPayloadRef.current = value;
                collectedAchievementGeneration = requestGeneration;
                achievementReuseKeyRef.current = {
                  timezone,
                  version: beforeVersion ?? "",
                  generation: requestGeneration,
                };
              }

              return value;
            })
            .catch((cause: unknown) => {
              throw isAchievementsUnauthorized(cause)
                ? new DashboardApiError("unauthorized", 401)
                : cause;
            }),
          setAchievementState,
          undefined,
          (value) => {
            collected.achievements = value;
          },
        );
      }
    },
    [
      filters.deviceId,
      filters.from,
      filters.range,
      filters.sources,
      filters.to,
      range,
      redirectToLogin,
      rowFilter,
      timezone,
    ],
  );

  useEffect(() => {
    if (accessToken) void loadAll(accessToken);
  }, [accessToken, loadAll]);

  useEffect(
    () => () => {
      loadSeq.current += 1;
      manualSeq.current = 0;
      loadController.current?.abort();
    },
    [],
  );

  // Bumps the hourly fetch; `silent` keeps auto refreshes overlay-free.
  const refreshHourly = useCallback((silent: boolean) => {
    hourlySilentRef.current = silent;
    setHourlyRefresh((value) => value + 1);
  }, []);

  // Auto refresh is opt-in (settings → data refresh); the manual button is the
  // baseline. Both triggers share one cooldown so quick tab round-trips do not
  // refetch, and scheduled runs stay silent — no blur overlay.
  useEffect(() => {
    if (!accessToken) return;
    if (!refreshOnVisible && refreshIntervalMinutes <= 0) return;

    let timer: number | undefined;

    const autoRefresh = () => {
      if (Date.now() - lastAttemptAt.current < AUTO_REFRESH_COOLDOWN_MS) {
        return;
      }
      void loadAll(accessToken, { silent: true });
      if (detailView === "hourly") refreshHourly(true);
    };

    const startTimer = () => {
      window.clearInterval(timer);
      if (refreshIntervalMinutes <= 0) return;
      timer = window.setInterval(() => {
        if (document.visibilityState === "visible") autoRefresh();
      }, refreshIntervalMinutes * 60_000);
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (refreshOnVisible) autoRefresh();
      startTimer();
    };

    startTimer();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    accessToken,
    detailView,
    loadAll,
    refreshHourly,
    refreshIntervalMinutes,
    refreshOnVisible,
  ]);

  const effectiveHourlyDay = hourlyDay || dayKeyInTz(new Date(), timezone);

  useEffect(() => {
    if (!accessToken || detailView !== "hourly") return;

    let cancelled = false;
    const controller = new AbortController();
    // Consume the one-shot flag: dependency-driven runs (day switch, timezone)
    // still show the panel spinner.
    const silent = hourlySilentRef.current;

    hourlySilentRef.current = false;
    if (!silent) setHourlyRefreshing(true);
    void fetchHourly(accessToken, {
      day: effectiveHourlyDay,
      tz: timezone,
      deviceId: filters.deviceId || null,
      ...rowFilter,
      signal: controller.signal,
    })
      .then((result) => {
        if (!cancelled) {
          setHourlyState({ status: "ready", data: result.data });
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (isUnauthorized(error)) {
          redirectToLogin();

          return;
        }
        setHourlyState((previous) =>
          previous.data != null ? previous : { status: "error", data: null },
        );
      })
      .finally(() => {
        if (!cancelled && !silent) setHourlyRefreshing(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    accessToken,
    detailView,
    effectiveHourlyDay,
    filters.deviceId,
    hourlyRefresh,
    redirectToLogin,
    rowFilter,
    timezone,
  ]);

  const summary = summaryState.data;
  const dashboard = dashboardState.data;
  // Stable fallback arrays: memoized children (TopModels, CostAnalysisModal,
  // charts) keep their memo hits across refresh renders instead of seeing a
  // fresh [] identity each time.
  const daily = useMemo(() => dailyState.data ?? [], [dailyState.data]);
  const monthly = useMemo(() => monthlyState.data ?? [], [monthlyState.data]);
  const breakdown = useMemo(
    () => breakdownState.data ?? [],
    [breakdownState.data],
  );
  // The breakdown request carries the selected sources, so its rows only cover
  // the current selection — deriving the options from it collapses a
  // multi-select to a single entry that cannot grow. Accumulate the rows per
  // window (range / zone / device) so the dropdown keeps offering every source
  // that window has. shortcut: the previous window's payload stays mounted
  // while the next one loads, so a source only it had lingers until the window
  // changes again; drop this once the endpoint returns an unfiltered list.
  const sourceWindowKey = `${range.fromDay}|${range.toDay}|${timezone}|${filters.deviceId}`;
  const [knownSources, setKnownSources] = useState<{
    key: string;
    rows: Map<string, string>;
  }>({ key: "", rows: new Map() });

  useEffect(() => {
    setKnownSources((previous) => {
      const rows =
        previous.key === sourceWindowKey
          ? new Map(previous.rows)
          : new Map<string, string>();

      for (const source of canonicalSourceRows(breakdown))
        rows.set(source.id, source.label);

      return { key: sourceWindowKey, rows };
    });
  }, [breakdown, sourceWindowKey]);

  const sourceOptions = useMemo(
    () =>
      [
        ...(knownSources.key === sourceWindowKey
          ? knownSources.rows
          : EMPTY_SOURCE_ROWS),
      ].map(([id, label]) => ({ id, label, sourceIds: [id] })),
    [knownSources, sourceWindowKey],
  );
  // Hero KPI: the highest-usage day of the window (all-time peak under the
  // default 总计 range). Read from the already-fetched daily series.
  const peak = useMemo(() => peakDay(daily), [daily]);
  const heatmap = heatmapState.data;
  const activeDevices = useMemo(
    () => dashboard?.devices.filter((device) => device.active) ?? [],
    [dashboard],
  );

  // Monthly budget (D5): compare the current UTC month's cost (monthly
  // buckets are UTC-fixed, §2.7) against the preference from settings; the
  // hero cost line turns danger and a toast fires once per crossing.
  const monthlyBudgetUsd = useBudgetStore((state) => state.monthlyBudgetUsd);
  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const monthCostUsd = useMemo(
    () =>
      monthly.find((point) => point.month === currentMonthKey)
        ?.total_cost_usd ?? 0,
    [currentMonthKey, monthly],
  );
  const budgetExceeded =
    monthlyBudgetUsd > 0 && monthCostUsd > monthlyBudgetUsd;
  const budgetWarnedRef = useRef(false);

  useEffect(() => {
    if (!budgetExceeded) {
      budgetWarnedRef.current = false;

      return;
    }
    if (budgetWarnedRef.current) return;
    budgetWarnedRef.current = true;
    toast(
      formatMessage(copy.budget.exceeded, locale, {
        budget: formatCost(monthlyBudgetUsd),
        spent: formatCost(monthCostUsd),
      }),
    );
  }, [
    budgetExceeded,
    copy,
    formatCost,
    locale,
    monthCostUsd,
    monthlyBudgetUsd,
  ]);

  const hasData = (summary?.totals.total_tokens ?? 0) > 0;
  const hasFilters =
    filters.deviceId !== "" ||
    filters.range !== "all" ||
    filters.tz !== "" ||
    filters.from !== "" ||
    filters.to !== "" ||
    filters.sources.length > 0;

  const detailRows = useMemo<DetailRow[]>(
    () =>
      buildDetailRows({
        daily,
        detailView,
        formatDate,
        formatMonth,
        hourly: hourlyState.data,
        monthly,
      }),
    [daily, detailView, formatDate, formatMonth, hourlyState.data, monthly],
  );

  const retryAll = () => {
    if (!accessToken) return;

    // Manual refresh forces past the data-version gate: it is also the
    // escape hatch for changes the run table cannot see (reconcile, replays).
    void loadAll(accessToken, { force: true });
    // loadAll never touches the hourly slot; the visible hourly tab must not
    // look stale after a manual refresh.
    if (detailView === "hourly") refreshHourly(false);
  };

  // The detail card retries only the slot it shows: hourly has its own fetch,
  // daily/monthly ride along with loadAll.
  const retryDetail = useCallback(() => {
    if (detailView === "hourly") {
      refreshHourly(false);

      return;
    }
    if (accessToken) void loadAll(accessToken);
  }, [accessToken, detailView, loadAll, refreshHourly]);

  const openCostModal = useCallback(() => setCostOpen(true), []);

  const handleExport = useCallback(
    async (selection: {
      format: UsageExportFormat;
      granularity: UsageExportGranularity;
    }) => {
      if (!accessToken || exporting) return;
      setExporting(true);
      try {
        const result = await exportUsage({
          fromIso: range.fromIso,
          toIso: range.toIso,
          tz: timezone,
          deviceId: filters.deviceId || null,
          sources: filters.sources,
          ...selection,
        });
        const url = URL.createObjectURL(result.blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = result.filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);

        if (result.truncated) {
          toast(
            formatMessage(copy.exportActions.truncated, locale, {
              exported: formatNumber(result.exported),
              total: formatNumber(result.total),
            }),
          );
        } else if (result.rangeClamped) {
          toast(copy.exportActions.rangeClamped);
        } else {
          toast(copy.exportActions.success);
        }
      } catch (error) {
        if (isUnauthorized(error)) redirectToLogin();
        else toast(copy.exportActions.error);
      } finally {
        setExporting(false);
      }
    },
    [
      accessToken,
      copy,
      exporting,
      filters.deviceId,
      filters.sources,
      formatNumber,
      locale,
      range,
      redirectToLogin,
      timezone,
    ],
  );

  // Heatmap cell → sessions for that exact day (D1). The cell's day belongs to
  // the dashboard's effective timezone; only an explicit dashboard override
  // travels with the link — the browser zone needs no param because Sessions
  // falls back to it, and carrying it would leak the default into the URL.
  const openSessionsForDay = useCallback(
    (day: string) => {
      const query = new URLSearchParams({ from: day, to: day });

      if (filters.tz) query.set("tz", filters.tz);
      router.push(`/sessions?${query.toString()}`);
    },
    [filters.tz, router],
  );

  // Empty-state escape hatch: the runs list carries the per-device capture
  // health (the former standalone status page was folded away, 2026-11-07).
  const openSyncRuns = useCallback(() => router.push("/sync-runs"), [router]);

  // Trend click pins the hourly table to the clicked day.
  const openHourlyForDay = useCallback((day: string) => {
    setHourlyDay(day);
    setDetailView("hourly");
  }, []);

  const detailState =
    detailView === "hourly"
      ? hourlyState
      : detailView === "monthly"
        ? monthlyState
        : dailyState;

  const shareInput = useMemo(
    () =>
      buildShareInput({
        breakdown,
        formatCost,
        formatDate,
        formatNumber,
        formatPercent,
        formatTokens,
        heatmap,
        locale,
        peak,
        profile,
        range,
        summary: summary ?? null,
        timezone,
        tzLabel,
      }),
    [
      breakdown,
      formatCost,
      formatDate,
      formatNumber,
      formatPercent,
      formatTokens,
      heatmap,
      locale,
      peak,
      profile,
      range,
      summary,
      timezone,
    ],
  );

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 md:px-8">
      <DashboardFilterBar
        activeDevices={activeDevices}
        copy={copy}
        devicesLoading={dashboardState.status === "loading"}
        exportReady={accessToken != null}
        exporting={exporting}
        filters={filters}
        lastUpdatedAt={lastUpdatedAt}
        locale={locale}
        refreshing={refreshing}
        shareInput={shareInput}
        sourceOptions={sourceOptions}
        onApply={applyFilters}
        onExport={(selection) => void handleExport(selection)}
        onRefresh={retryAll}
      />

      {refreshFailed && summaryState.status === "ready" && summaryState.data ? (
        <StaleDataBanner
          message={copy.states.refreshError}
          retry={retryAll}
          retryLabel={copy.states.retry}
        />
      ) : null}

      <DashboardBody
        achievements={achievementState.data}
        achievementsStatus={achievementState.status}
        breakdown={breakdown}
        breakdownStatus={breakdownState.status}
        budgetExceeded={budgetExceeded}
        copy={copy}
        daily={daily}
        dailyStatus={dailyState.status}
        dashboard={dashboard}
        dashboardStatus={dashboardState.status}
        detailDay={effectiveHourlyDay}
        detailRows={detailRows}
        detailStatus={detailState.status}
        detailView={detailView}
        hasData={hasData}
        hasFilters={hasFilters}
        heatmap={heatmap}
        heatmapStatus={heatmapState.status}
        hourlyRefreshing={hourlyRefreshing}
        locale={locale}
        monthly={monthly}
        monthlyStatus={monthlyState.status}
        peakDay={peak}
        previousSummary={previousSummary}
        range={range}
        rangePickerMax={rangePickerMax}
        refreshing={refreshing}
        selectedDeviceId={filters.deviceId}
        summary={summary}
        summaryStatus={summaryState.status}
        timezone={timezone}
        trendMode={trendMode}
        trendSelectedDay={hourlyDay}
        onClearFilters={() =>
          applyFilters({
            range: "all",
            from: "",
            to: "",
            tz: "",
            deviceId: "",
            sources: [],
          })
        }
        onDaySelect={openSessionsForDay}
        onDetailRetry={retryDetail}
        onDetailViewChange={setDetailView}
        onDeviceSelect={(deviceId) =>
          applyFilters({ deviceId: deviceId ?? "" })
        }
        onHourlyDayChange={setHourlyDay}
        onOpenSyncRuns={openSyncRuns}
        onRetry={retryAll}
        onTrendDaySelect={openHourlyForDay}
        onTrendModeChange={setTrendMode}
        onViewAll={openCostModal}
      />

      <CostAnalysisModal
        copy={copy}
        daily={daily}
        open={costOpen}
        sources={breakdown}
        onOpenChange={setCostOpen}
      />
    </main>
  );
}
