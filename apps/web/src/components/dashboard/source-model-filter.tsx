"use client";

import type { Key } from "@heroui/react";
import type { DashboardCopy } from "@/lib/copy/dashboard";

import { Layers } from "@gravity-ui/icons";
import { ListBox, Popover, Select } from "@heroui/react";

import { SourceIcon } from "@/components/source-icon";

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
  const selectedSource = sources.find(
    (source) => source.id === selectedSources[0],
  );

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
          <Select.Value>
            {({ isPlaceholder, selectedText }) => (
              <span className="flex min-w-0 items-center gap-2">
                {selectedSources.length > 0 ? (
                  <SourceIcon
                    label={selectedSource?.sourceIds[0] ?? selectedSources[0]}
                    size={14}
                  />
                ) : (
                  <Layers
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted"
                  />
                )}
                <span className="truncate">
                  {isPlaceholder ? copy.allSources : selectedText}
                </span>
              </span>
            )}
          </Select.Value>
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
                <SourceIcon
                  label={source.sourceIds[0] ?? source.id}
                  size={14}
                />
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
