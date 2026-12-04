import { conversationPattern, draftProject, pageMachine, type Page } from "../tabs";
import {
  type SettingsPage,
  isMachineId,
  localMachine,
  machinePageOf,
  settingsPages,
} from "./machines";

export interface SettingsPath {
  readonly kind: "settings";
  readonly page: SettingsPage;
  readonly machine?: string | undefined;
  readonly item?: string | undefined;
}

export type PagePath = Page | SettingsPath;

function settingsPageOf(value: string | undefined): SettingsPage | null {
  return settingsPages.find((page) => page === value) ?? null;
}

function decoded(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function settingsPath(parts: readonly string[]): SettingsPath {
  const [second, third, fourth] = parts;
  if (second === "devices" && third === undefined)
    return { kind: "settings", page: "machines", item: localMachine };
  if (second !== undefined && isMachineId(second) && third === "devices" && fourth === undefined)
    return { kind: "settings", page: "machines", item: second };
  const page = settingsPageOf(second);
  if (page !== null) {
    const item =
      (page === "executors" || page === "machines") && third !== undefined && fourth === undefined
        ? decoded(third)
        : null;
    return item === null ? { kind: "settings", page } : { kind: "settings", page, item };
  }
  const scoped = settingsPageOf(third);
  if (
    second !== undefined &&
    isMachineId(second) &&
    scoped !== null &&
    machinePageOf(scoped) !== null
  ) {
    const item =
      scoped === "executors" && fourth !== undefined && parts.length === 3 ? decoded(fourth) : null;
    return item === null
      ? { kind: "settings", page: scoped, machine: second }
      : { kind: "settings", page: scoped, machine: second, item };
  }
  return { kind: "settings", page: "general" };
}

export function parsePath(pathname: string): PagePath {
  const parts = pathname.split("/").filter((part) => part !== "");
  const [first = "", second, third] = parts;
  switch (first) {
    case "settings":
      return settingsPath(parts.slice(1));
    case "c": {
      if (parts.length === 2 && second !== undefined && conversationPattern.test(second))
        return { kind: "conversation", machine: localMachine, id: second };
      const machine = parts.length === 3 ? pageMachine(second) : null;
      return machine !== null && third !== undefined && conversationPattern.test(third)
        ? { kind: "conversation", machine, id: third }
        : { kind: "home" };
    }
    case "new": {
      if (parts.length === 3) {
        const machine = pageMachine(second);
        const project = draftProject(third);
        return machine === null || project === null
          ? { kind: "draft", machine: localMachine, project: null }
          : { kind: "draft", machine, project };
      }
      return { kind: "draft", machine: localMachine, project: draftProject(second) };
    }
    default:
      return { kind: "home" };
  }
}

function scoped(machine: string | undefined): string | null {
  return machine === undefined || machine === localMachine ? null : machine;
}

export function pathOf(route: PagePath): string {
  switch (route.kind) {
    case "home":
      return "/";
    case "conversation": {
      const machine = scoped(route.machine);
      return machine === null ? `/c/${route.id}` : `/c/${machine}/${route.id}`;
    }
    case "draft": {
      if (route.project === null) return "/new";
      const machine = scoped(route.machine);
      return machine === null ? `/new/${route.project}` : `/new/${machine}/${route.project}`;
    }
    case "settings": {
      const machine = machinePageOf(route.page) === null ? null : scoped(route.machine);
      const base =
        machine === null ? `/settings/${route.page}` : `/settings/${machine}/${route.page}`;
      return route.item === undefined ? base : `${base}/${encodeURIComponent(route.item)}`;
    }
  }
}
