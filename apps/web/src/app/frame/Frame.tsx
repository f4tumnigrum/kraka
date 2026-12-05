import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useAlerts } from "../../features/notifications/notification-alerts";
import { phrases } from "../../shared/i18n/conversations";
import { useRouteTitle } from "./title";
import { useKeys } from "../../hooks/use-keys";
import { useReadable } from "../../hooks/use-readable";
import type { Platform } from "../../platform/contract";
import {
  type CommandId,
  type Keys,
  type Page,
  localMachine,
  pageKey,
  shortcutOf,
  wantsAttention,
} from "@kraka/interface-core";
import { conversationOfKey } from "../../features/machines/keyed-pages";
import { localOf, worldOf } from "../../features/machines/machine-world";
import { useText } from "../../shared/i18n/text";
import { AppMenu } from "./AppMenu";
import { CommandContext, CommandHub } from "../../navigation/command-hub";
import { Main } from "./Main";
import { ProjectPaletteHost } from "../../features/projects/ProjectPaletteHost";
import { useMediaQuery } from "./media";
import { navigate, replace, type Route, type SettingsPage } from "../../navigation/route";
import { useWindowNavigation } from "../../navigation/useWindowNavigation";
import { useWindowCommands } from "../../navigation/useWindowCommands";
import { visibleRoute } from "../../navigation/window-state";
import { Sidebar } from "./Sidebar";
import { SidebarGlyph } from "./SidebarGlyph";
import { Splitter } from "./Splitter";
import { TabStrip, tabId } from "./TabStrip";
import { TitleButton } from "./TitleButton";
import { ZoomToast } from "./ZoomToast";

const sidebarId = "sidebar";

interface ControlsProps {
  readonly platform: Platform;
  readonly keys: Keys;
  readonly shown: boolean;
  readonly calling: boolean;
  readonly run: (id: CommandId) => void;
}

function hasAppMenu(platform: Platform): boolean {
  return platform.kind === "desktop" && platform.os !== "mac";
}

function Controls({ platform, keys, shown, calling, run }: ControlsProps) {
  const text = useText();
  const { language } = useReadable(platform.language);
  return (
    <div className="titlebar titlebar-start drag absolute top-0 left-0 z-50" data-region="titlebar">
      {hasAppMenu(platform) ? <AppMenu keys={keys} run={run} available={() => true} /> : null}
      <TitleButton
        variant="sidebar"
        label={
          calling
            ? phrases(language, [text.frame.toggleSidebar, text.frame.attention])
            : text.frame.toggleSidebar
        }
        shortcut={shortcutOf(keys, "sidebar.toggle")}
        pressed={shown}
        badge={calling}
        controls={sidebarId}
        onClick={() => {
          run("sidebar.toggle");
        }}
      >
        <SidebarGlyph open={shown} />
      </TitleButton>
    </div>
  );
}

export function Frame({ platform }: { readonly platform: Platform }) {
  const text = useText();
  const world = worldOf(platform.machines);
  const navigation = useWindowNavigation(platform.layout, world);
  const state = useReadable(navigation.state);
  const route = visibleRoute(state);
  const { layout } = state;
  const { tabs } = layout;
  const title = useRouteTitle(route, world);
  const machines = useReadable(world.list);
  const keys = useKeys(platform);
  const [hub] = useState(() => new CommandHub());
  const wide = useMediaQuery("(min-width: 760px)");
  const [drawer, setDrawer] = useState(false);
  const [resizing, setResizing] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const shown = wide ? layout.open : drawer;
  const listed = useReadable(world.threads.state);
  const openKey = route.kind === "conversation" ? pageKey(route) : null;
  const calling = !shown && wantsAttention(listed.rows, openKey);
  const localEnvironment = localOf(machines)?.environmentId ?? null;
  const tabbed = route.kind !== "settings" && tabs.list.length > 1;

  useEffect(() => {
    if (!resizing) platform.saveLayout(layout);
  }, [platform, layout, resizing]);

  useEffect(() => {
    document.title = title ?? text.app;
  }, [title, text]);

  useEffect(() => {
    if (wide) setDrawer(false);
  }, [wide]);

  useEffect(() => {
    if (localEnvironment === null || route.kind === "home") return;
    if (route.machine === localEnvironment) replace({ ...route, machine: localMachine });
  }, [route, localEnvironment]);

  useEffect(() => {
    if (!drawer) return;
    const close = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("keydown", close);
    };
  }, [drawer]);

  const visit = (next: Route): void => {
    navigate(next);
    setDrawer(false);
  };
  const openSettings = (page: SettingsPage): void => {
    visit({ kind: "settings", page });
  };
  const back = (): void => {
    visit(navigation.page);
  };
  const openInTab = (page: Page, background: boolean): void => {
    navigation.open(page, background);
    setDrawer(false);
  };
  useAlerts({ ...platform, threads: world.threads }, openKey, (key) => {
    openInTab(conversationOfKey(key), false);
  });

  const run = useWindowCommands({
    platform,
    navigation,
    frame,
    keys,
    hub,
    visit,
    toggleSidebar: () => {
      if (wide) navigation.updateLayout((current) => ({ ...current, open: !current.open }));
      else setDrawer((open) => !open);
    },
    revealSidebar: () => {
      if (wide)
        navigation.updateLayout((current) => (current.open ? current : { ...current, open: true }));
      else setDrawer(true);
    },
  });

  const style = {
    "--sidebar-width": `${String(layout.width)}px`,
    "--controls": hasAppMenu(platform) ? 2 : 1,
  } as CSSProperties;

  return (
    <CommandContext value={hub}>
      <ProjectPaletteHost
        platform={platform}
        world={world}
        onOpenProject={(machine, project) => {
          visit({ kind: "draft", machine, project });
        }}
      >
        <div
          ref={frame}
          className="frame"
          data-wide={wide ? "" : undefined}
          data-sidebar={shown ? "open" : "closed"}
          data-resizing={resizing ? "" : undefined}
          style={style}
        >
          <Sidebar
            id={sidebarId}
            route={route}
            shown={shown}
            drawer={!wide}
            platform={platform}
            world={world}
            layout={layout}
            onLayout={navigation.updateLayout}
            onNavigate={visit}
            onOpenTab={openInTab}
            onSettings={openSettings}
            onBack={back}
          />
          {wide && layout.open ? (
            <Splitter
              width={layout.width}
              controls={sidebarId}
              onResize={(width) => {
                navigation.updateLayout((current) => ({ ...current, width }));
              }}
              onCollapse={() => {
                navigation.updateLayout((current) => ({ ...current, open: false }));
              }}
              onResizing={setResizing}
            />
          ) : null}
          {!wide && drawer ? (
            <div
              className="fixed inset-0 z-30 bg-black/20 dark:bg-black/40"
              aria-hidden
              onClick={() => {
                setDrawer(false);
              }}
            />
          ) : null}
          <Main
            route={route}
            platform={platform}
            world={world}
            panelWidth={layout.panel}
            onPanelWidth={(panel) => {
              navigation.updateLayout((current) => ({ ...current, panel }));
            }}
            leading={!(wide && layout.open)}
            panel={tabbed ? tabId(tabs.active) : null}
            header={
              !tabbed ? (
                <span className="truncate pr-1 pl-1 text-ui-body font-semibold text-sidebar-foreground/85">
                  {title ?? ""}
                </span>
              ) : (
                <TabStrip
                  platform={platform}
                  world={world}
                  tabs={tabs}
                  keys={keys}
                  onSelect={navigation.select}
                  onClose={navigation.close}
                  onCloseOthers={navigation.closeOthers}
                  onCloseAfter={navigation.closeAfter}
                  onNew={() => {
                    run("tab.new");
                  }}
                  onMove={navigation.move}
                />
              )
            }
          />
          <Controls platform={platform} keys={keys} shown={shown} calling={calling} run={run} />
          <ZoomToast platform={platform} />
        </div>
      </ProjectPaletteHost>
    </CommandContext>
  );
}
