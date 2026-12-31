"use client";

import type { Key } from "@heroui/react";
import type { DashboardCopy } from "@/lib/copy/dashboard";

import { Layers } from "@gravity-ui/icons";
import { ListBox, Popover, Select } from "@heroui/react";
import { useEffect, useRef, useState } from "react";

import { sourceFilterCommit } from "./source-filter-selection";

import { SourceIcon } from "@/components/source-icon";

export interface SourceFilterOption {
  id: string;
  label: string;
  sourceIds: string[];
}

export function SourceFilter({
  copy,
  selectedSources,
  sources,
  onSourcesChange,
}: {
  copy: DashboardCopy;
  selectedSources: string[];
  sources: SourceFilterOption[];
  onSourcesChange: (keys: string[]) => void;
}) {
  const [draftSources, setDraftSources] = useState(selectedSources);
  const draftSourcesRef = useRef(selectedSources);
  const [isOpen, setIsOpen] = useState(false);
  const asKeys = (keys: Key[]) => keys.map(String);
  const updateDraft = (next: string[]) => {
    draftSourcesRef.current = next;
    setDraftSources(next);
  };

  useEffect(() => {
    if (!isOpen) {
      draftSourcesRef.current = selectedSources;
      setDraftSources(selectedSources);
    }
  }, [isOpen, selectedSources]);

  const selectedSource = sources.find(
    (source) => source.id === selectedSources[0],
  );

  return (
    <Select
      aria-label={copy.sourceLabel}
      className="w-44"
      placeholder={copy.allSources}
      selectionMode="multiple"
      value={draftSources}
      onChange={(keys) => updateDraft(asKeys(keys))}
      onClear={() => {
        updateDraft([]);
        const committed = sourceFilterCommit([], selectedSources);

        if (committed) onSourcesChange(committed);
      }}
      onOpenChange={(open) => {
        setIsOpen(open);

        if (open) {
          updateDraft(selectedSources);

          return;
        }

        const committed = sourceFilterCommit(
          draftSourcesRef.current,
          selectedSources,
        );

        if (committed) onSourcesChange(committed);
      }}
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
              <SourceIcon label={source.sourceIds[0] ?? source.id} size={14} />
              {source.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
