import { brand } from "@kraka/interface-core";
import { type Route, parseRoute, pathOf } from "./route-path";

export { type Route, type SettingsPage, parseRoute, pathOf, settingsPages } from "./route-path";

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
