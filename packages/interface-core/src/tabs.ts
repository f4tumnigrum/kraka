import { isMachineId, localMachine, machineKey } from "./machines/machines";

const ulid = "[0-9A-HJKMNP-TV-Z]{26}";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const conversationPattern = new RegExp(`^(?:cnv_${ulid}|${uuid})$`);
export const projectPattern = new RegExp(`^(?:prj_${ulid}|${uuid})$`);

export type Page =
  | { readonly kind: "home" }
  | { readonly kind: "conversation"; readonly machine: string; readonly id: string }
  | { readonly kind: "draft"; readonly machine: string; readonly project: string | null };

export interface Tab {
  readonly key: string;
  readonly page: Page;
}

export interface Tabs {
  readonly list: readonly Tab[];
  readonly active: string;
}

export const maxTabs = 64;
export const maxClosed = 25;

const home: Page = { kind: "home" };
const keyPattern = /^t[1-9][0-9]{0,8}$/;

export const initialTabs: Tabs = { list: [{ key: "t1", page: home }], active: "t1" };

export function draftProject(value: unknown): string | null {
  return typeof value === "string" && projectPattern.test(value) ? value : null;
}

export function pageMachine(value: unknown): string | null {
  return value === undefined || value === localMachine
    ? localMachine
    : isMachineId(value)
      ? value
      : null;
}

export function pageKey(page: Page): string | null {
  switch (page.kind) {
    case "home":
      return null;
    case "conversation":
      return machineKey(page.machine, page.id);
    case "draft":
      return page.project === null ? null : machineKey(page.machine, page.project);
  }
}

export function parsePage(value: unknown): Page | null {
  if (typeof value !== "object" || value === null || !("kind" in value)) {
    return null;
  }
  switch (value.kind) {
    case "home":
      return home;
    case "conversation": {
      const machine = pageMachine("machine" in value ? value.machine : undefined);
      return machine !== null &&
        "id" in value &&
        typeof value.id === "string" &&
        conversationPattern.test(value.id)
        ? { kind: "conversation", machine, id: value.id }
        : null;
    }
    case "draft": {
      const machine = pageMachine("machine" in value ? value.machine : undefined);
      const project = "project" in value ? draftProject(value.project) : null;
      return machine === null || project === null
        ? { kind: "draft", machine: localMachine, project: null }
        : { kind: "draft", machine, project };
    }
    default:
      return null;
  }
}

export function parseTabs(value: unknown): Tabs {
  if (
    typeof value !== "object" ||
    value === null ||
    !("list" in value) ||
    !Array.isArray(value.list)
  ) {
    return initialTabs;
  }
  const keys = new Set<string>();
  const conversations = new Set<string>();
  const list: Tab[] = [];
  for (const item of value.list as unknown[]) {
    if (typeof item !== "object" || item === null || !("key" in item) || !("page" in item)) {
      continue;
    }
    const page = parsePage(item.page);
    const key = item.key;
    if (page === null || typeof key !== "string" || !keyPattern.test(key) || keys.has(key)) {
      continue;
    }
    if (page.kind === "conversation") {
      const held = machineKey(page.machine, page.id);
      if (conversations.has(held)) {
        continue;
      }
      conversations.add(held);
    }
    keys.add(key);
    list.push({ key, page });
  }
  const kept = list.slice(0, maxTabs);
  const [first] = kept;
  if (first === undefined) {
    return initialTabs;
  }
  const active = "active" in value && typeof value.active === "string" ? value.active : first.key;
  return { list: kept, active: kept.some((tab) => tab.key === active) ? active : first.key };
}

export function samePage(first: Page, second: Page): boolean {
  switch (first.kind) {
    case "home":
      return second.kind === "home";
    case "conversation":
      return (
        second.kind === "conversation" && second.machine === first.machine && second.id === first.id
      );
    case "draft":
      return (
        second.kind === "draft" &&
        second.machine === first.machine &&
        second.project === first.project
      );
  }
}

export function sameTabs(first: Tabs, second: Tabs): boolean {
  return (
    first.active === second.active &&
    first.list.length === second.list.length &&
    first.list.every((tab, index) => {
      const other = second.list[index];
      return other !== undefined && other.key === tab.key && samePage(other.page, tab.page);
    })
  );
}

export function activeTab(tabs: Tabs): Tab {
  return (
    tabs.list.find((tab) => tab.key === tabs.active) ??
    tabs.list[0] ?? { key: tabs.active, page: home }
  );
}

function freshKey(tabs: Tabs): string {
  const highest = tabs.list.reduce((most, tab) => Math.max(most, Number(tab.key.slice(1))), 0);
  return `t${String(highest + 1)}`;
}

function holding(tabs: Tabs, page: Page): Tab | undefined {
  return page.kind === "conversation"
    ? tabs.list.find((tab) => samePage(tab.page, page))
    : undefined;
}

export function selectTab(tabs: Tabs, key: string): Tabs {
  return key === tabs.active || !tabs.list.some((tab) => tab.key === key)
    ? tabs
    : { ...tabs, active: key };
}

export function arrive(tabs: Tabs, page: Page): Tabs {
  const current = activeTab(tabs);
  if (samePage(current.page, page)) {
    return tabs;
  }
  const other = holding(tabs, page);
  if (other !== undefined) {
    return selectTab(tabs, other.key);
  }
  return {
    ...tabs,
    list: tabs.list.map((tab) => (tab.key === current.key ? { key: tab.key, page } : tab)),
  };
}

export type Placement = "next" | "end";

export function openTab(
  tabs: Tabs,
  page: Page,
  background = false,
  placement: Placement = "next",
): Tabs {
  const other = holding(tabs, page);
  if (other !== undefined) {
    return background ? tabs : selectTab(tabs, other.key);
  }
  if (tabs.list.length >= maxTabs) {
    return background ? tabs : arrive(tabs, page);
  }
  const tab = { key: freshKey(tabs), page };
  const at =
    placement === "end"
      ? tabs.list.length
      : tabs.list.findIndex((known) => known.key === tabs.active) + 1;
  const list = [...tabs.list.slice(0, at), tab, ...tabs.list.slice(at)];
  return { list, active: background ? tabs.active : tab.key };
}

export interface Closing {
  readonly tabs: Tabs;
  readonly closed: readonly Page[];
}

function keepOnly(tabs: Tabs, keep: (tab: Tab, index: number) => boolean): Closing {
  const kept = tabs.list.filter(keep);
  const closed = tabs.list.filter((tab, index) => !keep(tab, index)).map((tab) => tab.page);
  if (closed.length === 0) {
    return { tabs, closed };
  }
  const first = kept[0];
  if (first === undefined) {
    const only = tabs.list.length === 1 && tabs.list[0]?.page.kind === "home";
    return only
      ? { tabs, closed: [] }
      : { tabs: { list: [{ key: freshKey(tabs), page: home }], active: freshKey(tabs) }, closed };
  }
  if (kept.some((tab) => tab.key === tabs.active)) {
    return { tabs: { list: kept, active: tabs.active }, closed };
  }
  const at = tabs.list.findIndex((tab) => tab.key === tabs.active);
  const after = tabs.list.slice(at + 1).find((tab) => kept.includes(tab));
  const before = tabs.list
    .slice(0, at)
    .reverse()
    .find((tab) => kept.includes(tab));
  return { tabs: { list: kept, active: (after ?? before ?? first).key }, closed };
}

export function closeTab(tabs: Tabs, key: string): Closing {
  return keepOnly(tabs, (tab) => tab.key !== key);
}

export function closeOthers(tabs: Tabs, key: string): Closing {
  const closing = keepOnly(tabs, (tab) => tab.key === key);
  return { tabs: selectTab(closing.tabs, key), closed: closing.closed };
}

export function closeAfter(tabs: Tabs, key: string): Closing {
  const at = tabs.list.findIndex((tab) => tab.key === key);
  return at < 0 ? { tabs, closed: [] } : keepOnly(tabs, (_tab, index) => index <= at);
}

export function dropConversations(tabs: Tabs, gone: ReadonlySet<string>): Tabs {
  return keepOnly(
    tabs,
    (tab) =>
      tab.page.kind !== "conversation" || !gone.has(machineKey(tab.page.machine, tab.page.id)),
  ).tabs;
}

export function pushClosed(closed: readonly Page[], pages: readonly Page[]): readonly Page[] {
  const worth = pages.filter((page) => page.kind !== "home");
  return worth.length === 0 ? closed : [...closed, ...worth].slice(-maxClosed);
}

export function selectNumber(tabs: Tabs, number: number): Tabs {
  const tab = number >= 9 ? tabs.list.at(-1) : tabs.list[number - 1];
  return tab === undefined ? tabs : selectTab(tabs, tab.key);
}

export function stepTab(tabs: Tabs, delta: number): Tabs {
  const count = tabs.list.length;
  const at = tabs.list.findIndex((tab) => tab.key === tabs.active);
  const tab = tabs.list[(((at + delta) % count) + count) % count];
  return tab === undefined ? tabs : selectTab(tabs, tab.key);
}

export function moveTab(tabs: Tabs, key: string, index: number): Tabs {
  const from = tabs.list.findIndex((tab) => tab.key === key);
  const tab = tabs.list[from];
  const to = Math.max(0, Math.min(tabs.list.length - 1, index));
  if (tab === undefined || from === to) {
    return tabs;
  }
  const rest = tabs.list.filter((known) => known.key !== key);
  return { ...tabs, list: [...rest.slice(0, to), tab, ...rest.slice(to)] };
}
