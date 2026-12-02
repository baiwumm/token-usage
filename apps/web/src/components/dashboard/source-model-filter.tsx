"use client";

import type { Key } from "@heroui/react";
import type { DashboardCopy } from "@/lib/copy/dashboard";

import { ListBox, Popover, Select } from "@heroui/react";

export interface FilterOption {
  id: string;
  label: string;
  sourceIds: string[];
}

export function SourceModelFilter({
  copy,
  models,
  selectedModels,
  selectedSources,
  sources,
  onModelsChange,
  onSourcesChange,
}: {
  copy: DashboardCopy;
  models: FilterOption[];
  selectedModels: string[];
  selectedSources: string[];
  sources: FilterOption[];
  onModelsChange: (keys: string[]) => void;
  onSourcesChange: (keys: string[]) => void;
}) {
  const asKeys = (keys: Key[]) => keys.map(String);

  return (
    <>
      <Select
        aria-label={copy.sourceLabel}
        className="w-44"
        placeholder={copy.allSources}
        selectionMode="multiple"
        value={selectedSources}
        onChange={(keys) => onSourcesChange(asKeys(keys))}
      >
        <Select.Trigger>
          <Select.Value />
          <Select.ClearButton />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <Popover.Arrow />
          <ListBox selectionMode="multiple">
            {sources.map((source) => (
              <ListBox.Item
                key={source.id}
                id={source.id}
                textValue={source.label}
              >
                {source.label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>

      <Select
        aria-label={copy.modelLabel}
        className="w-52"
        placeholder={copy.allModels}
        selectionMode="multiple"
        value={selectedModels}
        onChange={(keys) => onModelsChange(asKeys(keys))}
      >
        <Select.Trigger>
          <Select.Value />
          <Select.ClearButton />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <Popover.Arrow />
          <ListBox selectionMode="multiple">
            {models.map((model) => (
              <ListBox.Item
                key={model.id}
                id={model.id}
                textValue={model.label}
              >
                {model.label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    </>
  );
}
