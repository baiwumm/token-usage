export interface CommandPaletteItem {
  id: string;
  label: string;
  keywords: string;
  href?: string;
  action?: "sign-out";
}

export function filterCommandItems<T extends CommandPaletteItem>(
  items: readonly T[],
  query: string,
): T[] {
  const normalized = query.trim().toLowerCase();

  if (!normalized) return [...items];

  return items.filter((item) =>
    `${item.label} ${item.keywords}`.toLowerCase().includes(normalized),
  );
}
