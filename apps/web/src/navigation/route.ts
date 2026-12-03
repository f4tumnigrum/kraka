import { type Page, brand, conversationPattern, draftProject } from "@kraka/interface-core";

export const settingsPages = [
  "general",
  "appearance",
  "keys",
  "usage",
  "executors",
  "devices",
  "about",
] as const;

export type SettingsPage = (typeof settingsPages)[number];

export type Route =
  | Page
  | { readonly kind: "settings"; readonly page: SettingsPage; readonly item?: string | undefined };

export function parseRoute(pathname: string): Route {
  const [first = "", second, third] = pathname.split("/").filter((part) => part !== "");
  switch (first) {
    case "settings":
      return second === "executors" && third !== undefined
        ? { kind: "settings", page: "executors", item: decodeURIComponent(third) }
        : { kind: "settings", page: settingsPages.find((page) => page === second) ?? "general" };
    case "c":
      return second !== undefined && conversationPattern.test(second)
        ? { kind: "conversation", id: second }
        : { kind: "home" };
    case "new":
      return { kind: "draft", project: draftProject(second) };
    default:
      return { kind: "home" };
  }
}

export function pathOf(route: Route): string {
  switch (route.kind) {
    case "home":
      return "/";
    case "conversation":
      return `/c/${route.id}`;
    case "draft":
      return route.project === null ? "/new" : `/new/${route.project}`;
    case "settings":
      return route.item === undefined
        ? `/settings/${route.page}`
        : `/settings/${route.page}/${encodeURIComponent(route.item)}`;
  }
}

const navigated = `${brand.id}:navigate`;

export function subscribeRoute(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  window.addEventListener(navigated, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(navigated, listener);
  };
}

const stepKey = `${brand.id}:step`;
let furthest = 0;

function step(): number {
  const state: unknown = window.history.state;
  const value =
    typeof state === "object" && state !== null
      ? (state as Record<string, unknown>)[stepKey]
      : undefined;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function navigate(route: Route): void {
  const path = pathOf(route);
  if (path !== window.location.pathname) {
    const next = step() + 1;
    furthest = next;
    window.history.pushState({ [stepKey]: next }, "", path);
    window.dispatchEvent(new Event(navigated));
  }
}

export function replace(route: Route): boolean {
  const path = pathOf(route);
  if (path === window.location.pathname) {
    return false;
  }
  window.history.replaceState({ [stepKey]: step() }, "", path);
  window.dispatchEvent(new Event(navigated));
  return true;
}

export function goBack(): void {
  if (step() > 0) {
    window.history.back();
  }
}

export function goForward(): void {
  if (step() < furthest) {
    window.history.forward();
  }
}

export function canonicalize(fallback: Route = { kind: "home" }): void {
  const route = parseRoute(window.location.pathname);
  const path = pathOf(route.kind === "home" ? fallback : route);
  const at = step();
  furthest = at;
  if (path !== window.location.pathname || window.history.state === null) {
    window.history.replaceState({ [stepKey]: at }, "", path);
  }
}

export function currentRoute(): Route {
  return parseRoute(typeof window === "undefined" ? "/" : window.location.pathname);
}
