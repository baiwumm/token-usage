"use client";

import type { ComponentType, SVGProps } from "react";

import {
  Input,
  Label,
  ListBox,
  Modal,
  TextField,
  Typography,
} from "@heroui/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  filterCommandItems,
  type CommandPaletteItem,
} from "./command-palette-items";
import { NAV_ICONS } from "./nav-items";

import { NAV_COPY, NAV_ITEMS } from "@/lib/copy/nav";
import { useLocale } from "@/lib/copy/locale";

type PaletteCommand = CommandPaletteItem & {
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
};

export function CommandPalette({
  open,
  onOpenChange,
  onRequestSignOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestSignOut: () => void;
}) {
  const router = useRouter();
  const [locale] = useLocale();
  const copy = NAV_COPY[locale];
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const commands = useMemo<PaletteCommand[]>(
    () => [
      ...NAV_ITEMS.map((item) => ({
        id: `nav:${item.href}`,
        label: copy[item.key],
        keywords: item.href,
        href: item.href,
        icon: NAV_ICONS[item.key],
      })),
      {
        id: "action:sign-out",
        label: copy.signOut,
        keywords: "logout sign out 退出",
        action: "sign-out" as const,
      },
    ],
    [copy],
  );
  const filtered = useMemo(
    () => filterCommandItems(commands, query),
    [commands, query],
  );

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveId(null);

      return;
    }
    setActiveId(filtered[0]?.id ?? null);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);

    return () => window.clearTimeout(timer);
  }, [filtered, open]);

  const run = (item: PaletteCommand | undefined) => {
    if (!item) return;
    onOpenChange(false);
    if (item.href) router.push(item.href);
    else if (item.action === "sign-out") onRequestSignOut();
  };

  return (
    <Modal.Backdrop isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Container>
        <Modal.Dialog className="max-h-[80vh] w-[calc(100vw-2rem)] max-w-lg p-0">
          <Modal.Body className="p-0">
            <TextField
              className="border-border border-b p-3"
              name="command-search"
              value={query}
              onChange={setQuery}
            >
              <Label className="sr-only">{copy.commandPalette}</Label>
              <Input
                ref={inputRef}
                placeholder={copy.commandPalettePlaceholder}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (filtered.length === 0) return;
                    const current = filtered.findIndex(
                      (item) => item.id === activeId,
                    );
                    const delta = event.key === "ArrowDown" ? 1 : -1;
                    const next =
                      (current + delta + filtered.length) % filtered.length;

                    setActiveId(filtered[next]?.id ?? null);
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    run(filtered.find((item) => item.id === activeId));
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    onOpenChange(false);
                  }
                }}
              />
            </TextField>
            <div className="p-2">
              <Typography
                className="px-2 pb-2 text-xs"
                color="muted"
                type="body-xs"
              >
                {copy.commandPaletteHint}
              </Typography>
              <ListBox
                aria-label={copy.commandPalette}
                className="max-h-80 overflow-y-auto"
                selectedKeys={activeId ? new Set([activeId]) : new Set()}
                selectionMode="single"
                onAction={(key) =>
                  run(filtered.find((item) => item.id === key))
                }
                onSelectionChange={(keys) => {
                  const next = keys === "all" ? filtered[0]?.id : [...keys][0];

                  if (next) setActiveId(String(next));
                }}
              >
                {filtered.map((item) => {
                  const Icon = item.icon;

                  return (
                    <ListBox.Item
                      key={item.id}
                      id={item.id}
                      textValue={item.label}
                      variant={
                        item.action === "sign-out" ? "danger" : "default"
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        {Icon ? (
                          <Icon aria-hidden="true" className="size-4.5" />
                        ) : null}
                        <span className="truncate">{item.label}</span>
                      </span>
                    </ListBox.Item>
                  );
                })}
              </ListBox>
              {filtered.length === 0 ? (
                <Typography
                  className="text-muted px-2 py-6 text-center text-sm"
                  type="body-sm"
                >
                  {copy.commandPaletteEmpty}
                </Typography>
              ) : null}
            </div>
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
