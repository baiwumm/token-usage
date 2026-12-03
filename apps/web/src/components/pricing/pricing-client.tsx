"use client";

import type { PricingCatalogPage } from "@/lib/pricing";

import { Chip, Input, Label, TextField, Typography } from "@heroui/react";
import { useEffect, useMemo, useState } from "react";

import {
  DataTableCard,
  type DataTableColumn,
} from "@/components/data-table-card";
import { PRICING_COPY } from "@/lib/copy/pricing";
import { useLocale } from "@/lib/copy/locale";
import { formatMessage } from "@/lib/copy/message";
import { useFormat } from "@/lib/format/format";
import { loadable, type Loadable } from "@/lib/loadable";
import { fetchPricingCatalog } from "@/lib/pricing/api";

export function PricingClient() {
  const [locale] = useLocale();
  const copy = PRICING_COPY[locale];
  const { formatNumber, formatUsdRate } = useFormat();
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [refreshKey, setRefreshKey] = useState(0);
  const [state, setState] = useState<Loadable<PricingCatalogPage>>(loadable);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(queryInput.trim());
      setPage(1);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    let cancelled = false;

    setState((previous) => ({ status: "loading", data: previous.data }));
    void fetchPricingCatalog({
      query,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    })
      .then((payload) => {
        if (!cancelled) setState({ status: "ready", data: payload });
      })
      .catch(() => {
        if (!cancelled) {
          setState((previous) => ({ status: "error", data: previous.data }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [page, pageSize, query, refreshKey]);

  const columns = useMemo<
    DataTableColumn<PricingCatalogPage["entries"][number]>[]
  >(
    () => [
      {
        id: "model",
        header: copy.columnModel,
        cell: (row) => (
          <span className="break-all font-medium">{row.model}</span>
        ),
      },
      {
        id: "source",
        header: copy.columnSource,
        cell: (row) => row.scope ?? row.source ?? "—",
      },
      {
        id: "status",
        header: copy.columnStatus,
        cell: (row) => (
          <Chip
            color={
              row.status === "priced"
                ? "success"
                : row.status === "free"
                  ? "accent"
                  : "default"
            }
            size="sm"
            variant="soft"
          >
            {row.status === "priced"
              ? copy.statusPriced
              : row.status === "free"
                ? copy.statusFree
                : copy.statusUnpriced}
          </Chip>
        ),
      },
      {
        id: "input",
        header: copy.columnInput,
        cell: (row) => formatUsdRate(row.input),
        className: "text-end tabular-nums",
      },
      {
        id: "output",
        header: copy.columnOutput,
        cell: (row) => formatUsdRate(row.output),
        className: "text-end tabular-nums",
      },
      {
        id: "cache_read",
        header: copy.columnCacheRead,
        cell: (row) => formatUsdRate(row.cache_read),
        className: "text-end tabular-nums",
      },
      {
        id: "cache_write",
        header: copy.columnCacheWrite,
        cell: (row) => formatUsdRate(row.cache_write),
        className: "text-end tabular-nums",
      },
    ],
    [copy, formatUsdRate],
  );

  const payload = state.data;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 md:px-8">
      <DataTableCard
        bodyMaxHeight="max-h-[calc(100vh_-_290px)]"
        bodyScrollKey={page}
        columns={columns}
        empty={<Typography color="muted">{copy.empty}</Typography>}
        error={{
          message: copy.error,
          retryLabel: copy.retry,
          onRetry: () => setRefreshKey((value) => value + 1),
        }}
        extra={
          <TextField
            className="w-64"
            name="pricing-search"
            value={queryInput}
            onChange={setQueryInput}
          >
            <Label>{copy.searchLabel}</Label>
            <Input placeholder={copy.searchPlaceholder} variant="secondary" />
          </TextField>
        }
        hint={copy.hint}
        pagination={
          payload
            ? {
                labels: {
                  pageSummary: copy.pageSummary,
                  pageSize: copy.pageSize,
                  pageSizeItem: copy.pageSizeItem,
                  previous: copy.previous,
                  next: copy.next,
                },
                locale,
                page,
                pageSize,
                total: payload.total,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size);
                  setPage(1);
                },
              }
            : undefined
        }
        renderMobileRow={(row) => (
          <div className="border-border flex flex-col gap-2 rounded-2xl border p-3">
            <Typography className="break-all" weight="semibold">
              {row.model}
            </Typography>
            <Typography color="muted" type="body-xs">
              {row.scope ?? row.source ?? "—"} ·{" "}
              {row.status === "priced"
                ? copy.statusPriced
                : row.status === "free"
                  ? copy.statusFree
                  : copy.statusUnpriced}
            </Typography>
            <div className="text-muted grid grid-cols-2 gap-1 text-xs tabular-nums">
              <span>
                {copy.columnInput}: {formatUsdRate(row.input)}
              </span>
              <span>
                {copy.columnOutput}: {formatUsdRate(row.output)}
              </span>
              <span>
                {copy.columnCacheRead}: {formatUsdRate(row.cache_read)}
              </span>
              <span>
                {copy.columnCacheWrite}: {formatUsdRate(row.cache_write)}
              </span>
            </div>
          </div>
        )}
        rowKey={(row) => `${row.scope ?? ""}:${row.model}`}
        rows={payload?.entries ?? []}
        status={state.status}
        tableLabel={copy.title}
        title={
          <span className="flex items-center gap-2">
            {copy.title}
            {payload ? (
              <Chip color="default" size="sm" variant="soft">
                {formatMessage(copy.modelCount, locale, {
                  count: formatNumber(payload.total),
                })}
              </Chip>
            ) : null}
          </span>
        }
      />
    </main>
  );
}
