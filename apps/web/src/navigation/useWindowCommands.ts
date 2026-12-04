import { useEffect, useEffectEvent, type RefObject } from "react";
import {
  localMachine,
  type CommandId,
  type Keys,
  caretKeys,
  chordOf,
  commandAt,
  commandOf,
  isTabCommand,
  tabNumber,
} from "@kraka/interface-core";
import { moveFocus } from "../app/frame/regions";
import { useAppearance } from "../design-system/appearance/appearance-context";
import type { Platform } from "../platform/contract";
import type { CommandHub } from "./command-hub";
import { goBack, goForward, navigate, type Route } from "./route";
import { WindowNavigation } from "./window-state";

function editable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) {
    return ![
      "button",
      "checkbox",
      "radio",
      "range",
      "color",
      "file",
      "submit",
      "reset",
      "image",
    ].includes(target.type);
  }
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

interface CommandContext {
  readonly platform: Pick<Platform, "os" | "kind" | "onCommand">;
  readonly navigation: WindowNavigation;
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly keys: Keys;
  readonly hub: CommandHub;
  readonly visit: (route: Route) => void;
  readonly toggleSidebar: () => void;
  readonly revealSidebar: () => void;
}

export function useWindowCommands({
  platform,
  navigation,
  frame,
  keys,
  hub,
  visit,
  toggleSidebar,
  revealSidebar,
}: CommandContext) {
  const appearance = useAppearance();

  const run = (id: CommandId): void => {
    const { settings, layout } = navigation.state.get();
    if (isTabCommand(id)) {
      navigation.selectNumber(tabNumber(id));
      return;
    }
    switch (id) {
      case "conversation.new":
        visit({ kind: "draft", machine: localMachine, project: null });
        return;
      case "settings.open":
      case "keys.open":
        visit(
          id === "keys.open"
            ? { kind: "settings", page: "keys" }
            : (settings ?? { kind: "settings", page: "general" }),
        );
        return;
      case "navigation.back":
        goBack();
        return;
      case "navigation.forward":
        goForward();
        return;
      case "tab.new":
        navigation.newTab();
        return;
      case "tab.close":
        if (settings !== null) visit(navigation.page);
        else navigation.close(layout.tabs.active);
        return;
      case "tab.reopen":
        navigation.reopen();
        return;
      case "tab.next":
      case "tab.previous":
        navigation.step(id === "tab.next" ? 1 : -1);
        return;
      case "sidebar.toggle":
        toggleSidebar();
        return;
      case "list.archived":
        navigation.updateLayout((current) => ({ ...current, archived: !current.archived }));
        return;
      case "list.search":
        if (settings !== null) navigate(navigation.page);
        revealSidebar();
        hub.run(id);
        return;
      case "focus.next":
      case "focus.previous":
        if (frame.current !== null) moveFocus(frame.current, id === "focus.next" ? 1 : -1);
        return;
      case "appearance.mode": {
        const { mode } = appearance.saved;
        const dark =
          mode === "dark" ||
          (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
        void appearance.commit({ mode: dark ? "light" : "dark" }).catch(() => undefined);
        return;
      }
      case "view.actualSize":
      case "view.zoomIn":
      case "view.zoomOut":
        return;
      case "project.add":
        if (settings !== null) navigate(navigation.page);
        hub.run(id);
        return;
      case "conversation.newInProject":
      case "conversation.previous":
      case "conversation.next":
      case "conversation.attention":
      case "conversation.jump.1":
      case "conversation.jump.2":
      case "conversation.jump.3":
      case "conversation.jump.4":
      case "conversation.jump.5":
      case "conversation.jump.6":
      case "conversation.jump.7":
      case "conversation.jump.8":
      case "conversation.jump.9":
      case "conversation.pin":
      case "conversation.archive":
      case "conversation.settle":
        hub.run(id);
        return;
    }
  };

  useShortcutListeners(platform, keys, run);
  return run;
}

function useShortcutListeners(
  platform: CommandContext["platform"],
  keys: Keys,
  run: (id: CommandId) => void,
): void {
  const runCurrent = useEffectEvent(run);
  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const chord = chordOf(event, platform.os);
      const id = chord === null ? null : commandAt(keys, chord);
      if (chord === null || id === null) return;
      if (platform.kind === "desktop" && commandOf(id).menu !== null) return;
      if (caretKeys.has(chord.key) && editable(event.target)) return;
      event.preventDefault();
      runCurrent(id);
    };
    const off = platform.onCommand((id) => {
      runCurrent(id);
    });
    window.addEventListener("keydown", keydown);
    return () => {
      off();
      window.removeEventListener("keydown", keydown);
    };
  }, [platform, keys]);
}
