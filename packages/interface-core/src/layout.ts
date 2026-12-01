import { initialTabs, parseTabs, sameTabs, type Tabs } from "./tabs";

export const sidebarBounds = { min: 220, max: 420, initial: 280 } as const;

export const maxCollapsed = 512;

const groupKey = /^[A-Za-z0-9_]{1,64}$/;

export interface Layout {
  readonly width: number;
  readonly open: boolean;
  readonly collapsed: readonly string[];
  readonly archived: boolean;
  readonly tabs: Tabs;
}

export const initialLayout: Layout = {
  width: sidebarBounds.initial,
  open: true,
  collapsed: [],
  archived: false,
  tabs: initialTabs,
};

export function clampWidth(width: number): number {
  return Math.min(sidebarBounds.max, Math.max(sidebarBounds.min, Math.round(width)));
}

export function collapsedOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const keys = new Set<string>();
  for (const key of value) {
    if (typeof key === "string" && groupKey.test(key)) {
      keys.add(key);
    }
  }
  return [...keys].slice(-maxCollapsed);
}

export function parseLayout(value: unknown): Layout {
  if (typeof value !== "object" || value === null) {
    return initialLayout;
  }
  const width =
    "width" in value && typeof value.width === "number" && Number.isFinite(value.width)
      ? clampWidth(value.width)
      : initialLayout.width;
  const open = "open" in value && typeof value.open === "boolean" ? value.open : initialLayout.open;
  const collapsed = "collapsed" in value ? collapsedOf(value.collapsed) : initialLayout.collapsed;
  const archived =
    "archived" in value && typeof value.archived === "boolean"
      ? value.archived
      : initialLayout.archived;
  const tabs = "tabs" in value ? parseTabs(value.tabs) : initialLayout.tabs;
  return { width, open, collapsed, archived, tabs };
}

export function sameLayout(first: Layout, second: Layout): boolean {
  return (
    first.width === second.width &&
    first.open === second.open &&
    first.archived === second.archived &&
    sameTabs(first.tabs, second.tabs) &&
    first.collapsed.length === second.collapsed.length &&
    first.collapsed.every((key, index) => key === second.collapsed[index])
  );
}

export function setCollapsed(layout: Layout, key: string, collapsed: boolean): Layout {
  const others = layout.collapsed.filter((known) => known !== key);
  return { ...layout, collapsed: collapsedOf(collapsed ? [...others, key] : others) };
}

export function splitterKey(
  key: string,
  width: number,
  large: boolean,
): number | "collapse" | null {
  const step = large ? 64 : 16;
  switch (key) {
    case "ArrowLeft":
      return clampWidth(width - step);
    case "ArrowRight":
      return clampWidth(width + step);
    case "Home":
      return sidebarBounds.min;
    case "End":
      return sidebarBounds.max;
    case "Enter":
      return "collapse";
    default:
      return null;
  }
}
