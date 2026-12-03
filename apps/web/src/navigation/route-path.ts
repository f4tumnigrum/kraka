import { type Page, conversationPattern, draftProject } from "@kraka/interface-core";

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
