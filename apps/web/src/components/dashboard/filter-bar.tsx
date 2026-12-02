"use client";

// Dashboard filter bar: range presets (attached toolbar), timezone and device
// selects, and the share / refresh actions. The URL filter contract lives in
// filters.ts; this file only renders controls and hands patches back to the
// parent.

import type { DashboardCopy } from "@/lib/copy/dashboard";
import type { ShareCardData } from "@/components/share-card";
import type {
  DashboardDevice,
  UsageExportFormat,
  UsageExportGranularity,
} from "@/lib/dashboard/api";
import type { Filters } from "./filters";

import { ArrowDownToLine } from "@gravity-ui/icons";
import { useState } from "react";
import {
  Button,
  ListBox,
  Popover,
  Select,
  Spinner,
  Tooltip,
  Typography,
} from "@heroui/react";

import { SourceModelFilter, type FilterOption } from "./source-model-filter";

import { DeviceFilterSelect } from "@/components/device-filter-select";
import { RangePresetToolbar } from "@/components/range-preset-toolbar";
import { RefreshButton } from "@/components/refresh-button";
import { ShareCardButton } from "@/components/share-card-button";
import { browserTimezone, TIMEZONE_OPTIONS } from "@/lib/dashboard/ranges";

export function DashboardFilterBar({
  activeDevices,
  copy,
  devicesLoading,
  exporting,
  filters,
  lastUpdatedAt,
  locale,
  refreshing,
  shareInput,
  modelOptions,
  sourceOptions,
  onApply,
  onExport,
  onRefresh,
}: {
  activeDevices: DashboardDevice[];
  copy: DashboardCopy;
  devicesLoading: boolean;
  exporting: boolean;
  filters: Filters;
  lastUpdatedAt: number | null;
  locale: "zh" | "en";
  refreshing: boolean;
  /** Share input is ready — the share action stays disabled until it is. */
  shareInput: ShareCardData | null;
  modelOptions: FilterOption[];
  sourceOptions: FilterOption[];
  onApply: (patch: Partial<Filters>) => void;
  onExport: (selection: {
    format: UsageExportFormat;
    granularity: UsageExportGranularity;
  }) => void;
  onRefresh: () => void;
}) {
  const [exportOpen, setExportOpen] = useState(false);
  const exportItems: Array<{
    id: string;
    label: string;
    format: UsageExportFormat;
    granularity: UsageExportGranularity;
  }> = [
    {
      id: "csv-hourly",
      label: copy.exportActions.hourlyCsv,
      format: "csv",
      granularity: "hourly",
    },
    {
      id: "csv-daily",
      label: copy.exportActions.dailyCsv,
      format: "csv",
      granularity: "daily",
    },
    {
      id: "json-hourly",
      label: copy.exportActions.hourlyJson,
      format: "json",
      granularity: "hourly",
    },
    {
      id: "json-daily",
      label: copy.exportActions.dailyJson,
      format: "json",
      granularity: "daily",
    },
  ];

  return (
    <div className="flex flex-wrap items-center gap-3">
      <RangePresetToolbar
        ariaLabel={copy.rangeLabel}
        labels={copy.ranges}
        selected={filters.range}
        onSelect={(range) => onApply({ range, from: "", to: "" })}
      />

      <Select
        aria-label={copy.tzLabel}
        className="w-48"
        value={filters.tz || "__browser"}
        onChange={(key) => {
          if (key == null) return;
          const value = String(key);

          onApply({ tz: value === "__browser" ? "" : value });
        }}
      >
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <Popover.Arrow />
          <ListBox>
            <ListBox.Item
              key="__browser"
              id="__browser"
              textValue={copy.tzBrowser}
            >
              {`${copy.tzBrowser} (${browserTimezone()})`}
            </ListBox.Item>
            {TIMEZONE_OPTIONS.map((zone) => (
              <ListBox.Item key={zone} id={zone} textValue={zone}>
                {zone}
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>

      <DeviceFilterSelect
        placeholderMode
        allLabel={copy.allDevices}
        devices={activeDevices}
        label={copy.deviceLabel}
        loading={devicesLoading}
        value={filters.deviceId}
        onChange={(deviceId) => onApply({ deviceId })}
      />

      <SourceModelFilter
        copy={copy}
        models={modelOptions}
        selectedModels={filters.models}
        selectedSources={filters.sources}
        sources={sourceOptions}
        onModelsChange={(models) => onApply({ models })}
        onSourcesChange={(sources) => {
          const selectedSources = new Set(sources);
          const available = new Set(
            modelOptions
              .filter(
                (model) =>
                  selectedSources.size === 0 ||
                  model.sourceIds.some((sourceId) =>
                    selectedSources.has(sourceId),
                  ),
              )
              .map((model) => model.id),
          );

          onApply({
            sources,
            models: filters.models.filter((model) => available.has(model)),
          });
        }}
      />

      <div className="ml-auto flex items-center gap-1.5">
        <Popover isOpen={exportOpen} onOpenChange={setExportOpen}>
          <Tooltip delay={0}>
            <Button
              isIconOnly
              aria-busy={exporting}
              aria-label={
                exporting
                  ? copy.exportActions.exporting
                  : copy.exportActions.label
              }
              isDisabled={exporting}
              size="sm"
              variant="tertiary"
              onPress={() => setExportOpen(true)}
            >
              {exporting ? (
                <Spinner size="sm" />
              ) : (
                <ArrowDownToLine aria-hidden="true" className="size-4" />
              )}
            </Button>
            <Tooltip.Content showArrow placement="bottom">
              <Tooltip.Arrow />
              <Typography type="body-xs">
                {exporting
                  ? copy.exportActions.exporting
                  : copy.exportActions.label}
              </Typography>
            </Tooltip.Content>
          </Tooltip>
          <Popover.Content placement="bottom end">
            <Popover.Dialog>
              <Popover.Arrow />
              <ListBox
                aria-label={copy.exportActions.label}
                selectionMode="none"
                onAction={(key) => {
                  const item = exportItems.find((entry) => entry.id === key);

                  setExportOpen(false);
                  if (item)
                    onExport({
                      format: item.format,
                      granularity: item.granularity,
                    });
                }}
              >
                {exportItems.map((item) => (
                  <ListBox.Item
                    key={item.id}
                    id={item.id}
                    textValue={item.label}
                  >
                    {item.label}
                  </ListBox.Item>
                ))}
              </ListBox>
            </Popover.Dialog>
          </Popover.Content>
        </Popover>
        <ShareCardButton input={shareInput} />
        <RefreshButton
          lastUpdatedAt={lastUpdatedAt}
          lastUpdatedNone={copy.lastUpdatedNone}
          lastUpdatedTemplate={copy.lastUpdated}
          locale={locale}
          refreshLabel={copy.refresh}
          refreshing={refreshing}
          onPress={onRefresh}
        />
      </div>
    </div>
  );
}
