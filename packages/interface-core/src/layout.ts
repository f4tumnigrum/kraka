import { initialTabs, parseTabs, sameTabs, type Tabs } from "./tabs";
import { threadShelves, type ThreadShelf } from "./threads/thread-list";

export const sidebarBounds = { min: 220, max: 420, initial: 280 } as const;

const scopeKey = /^[A-Za-z0-9_-]{1,64}$/;

export interface Layout {
  readonly width: number;
  readonly open: boolean;
  readonly archived: boolean;
  readonly threads: ThreadLayout;
  readonly tabs: Tabs;
}

export interface ThreadLayout {
  readonly shelves: readonly ThreadShelf[];
  readonly scope: string | null;
}

export const initialThreadLayout: ThreadLayout = { shelves: ["working"], scope: null };

export const initialLayout: Layout = {
  width: sidebarBounds.initial,
  open: true,
  archived: false,
  threads: initialThreadLayout,
  tabs: initialTabs,
};

function parseThreadLayout(value: unknown): ThreadLayout {
  if (typeof value !== "object" || value === null) {
    return initialThreadLayout;
  }
  const shelves =
    "shelves" in value && Array.isArray(value.shelves)
      ? threadShelves.filter((shelf) => (value.shelves as unknown[]).includes(shelf))
      : initialThreadLayout.shelves;
  const scope =
    "scope" in value && typeof value.scope === "string" && scopeKey.test(value.scope)
      ? value.scope
      : null;
  return { shelves, scope };
}

export function toggleShelf(
  threads: ThreadLayout,
  shelf: ThreadShelf,
  open: boolean,
): ThreadLayout {
  const others = threads.shelves.filter((known) => known !== shelf);
  return {
    ...threads,
    shelves: threadShelves.filter((known) => (open ? [...others, shelf] : others).includes(known)),
  };
}

export function clampWidth(width: number): number {
  return Math.min(sidebarBounds.max, Math.max(sidebarBounds.min, Math.round(width)));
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
  const archived =
    "archived" in value && typeof value.archived === "boolean"
      ? value.archived
      : initialLayout.archived;
  const threads = "threads" in value ? parseThreadLayout(value.threads) : initialLayout.threads;
  const tabs = "tabs" in value ? parseTabs(value.tabs) : initialLayout.tabs;
  return { width, open, archived, threads, tabs };
}

export function sameLayout(first: Layout, second: Layout): boolean {
  return (
    first.width === second.width &&
    first.open === second.open &&
    first.archived === second.archived &&
    first.threads.scope === second.threads.scope &&
    first.threads.shelves.join() === second.threads.shelves.join() &&
    sameTabs(first.tabs, second.tabs)
  );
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
