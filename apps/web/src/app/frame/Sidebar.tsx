import {
  Bot,
  ChevronLeft,
  MonitorSmartphone,
  Gauge,
  Info,
  Keyboard,
  Server,
  Settings2,
  SunMoon,
  type LucideIcon,
} from "lucide-react";
import { useId } from "react";
import { Tip } from "../../features/conversations/sidebar/Tip";
import { ThreadSidebar, type ThreadSidebarHost } from "../../features/threads/ThreadSidebar";
import { cn } from "../../lib/utils";
import { useKeys } from "../../hooks/use-keys";
import { rove } from "../../lib/roving";
import { type Layout, type Page, shortcutOf } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { pathOf, settingsPages, type Route, type SettingsPage } from "../../navigation/route";
import { SidebarRow } from "./SidebarRow";
import { wallClock } from "../../lib/clock";
import { useReadable } from "../../hooks/use-readable";
import { localOf, type MachineWorld } from "../../features/machines/machine-world";

export interface SidebarProps {
  readonly id: string;
  readonly route: Route;
  readonly shown: boolean;
  readonly drawer: boolean;
  readonly platform: ThreadSidebarHost;
  readonly world: MachineWorld;
  readonly layout: Layout;
  readonly onLayout: (change: (layout: Layout) => Layout) => void;
  readonly onNavigate: (route: Route) => void;
  readonly onOpenTab: (page: Page, background: boolean) => void;
  readonly onSettings: (page: SettingsPage) => void;
  readonly onBack: () => void;
}

const settingsIcons: Readonly<Record<SettingsPage, LucideIcon>> = {
  general: Settings2,
  appearance: SunMoon,
  keys: Keyboard,
  usage: Gauge,
  executors: Bot,
  devices: MonitorSmartphone,
  machines: Server,
  about: Info,
};

function SettingsNav({
  page,
  platform,
  onSettings,
  onBack,
}: { readonly page: SettingsPage } & Pick<SidebarProps, "platform" | "onSettings" | "onBack">) {
  const text = useText();
  const keys = useKeys(platform);
  const titleId = useId();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center px-2 pt-1 pb-(--sidebar-section-gap)">
        <Tip label={text.settings.back} shortcut={shortcutOf(keys, "navigation.back")}>
          <button
            type="button"
            className="flex h-(--row) max-w-full min-w-0 items-center gap-2 rounded-md pr-2 pl-[6px] text-ui-body font-medium text-sidebar-foreground/80 sidebar-action outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/60"
            onClick={onBack}
          >
            <ChevronLeft className="size-4 shrink-0 stroke-[1.6]" aria-hidden />
            <span className="sr-only">{text.settings.back}</span>
            <span id={titleId} className="truncate">
              {text.settings.title}
            </span>
          </button>
        </Tip>
      </div>
      <ul
        aria-labelledby={titleId}
        className="scrollbar-none scroll-fade flex min-h-0 flex-1 flex-col gap-(--sidebar-item-gap) overflow-y-auto px-2 pt-0.5 pb-2"
        onKeyDown={rove}
      >
        {settingsPages.map((name) => (
          <li key={name}>
            <SidebarRow
              icon={settingsIcons[name]}
              label={text.settings[name]}
              href={pathOf({ kind: "settings", page: name })}
              selected={page === name}
              onSelect={() => {
                onSettings(name);
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Sidebar({
  id,
  route,
  shown,
  drawer,
  platform,
  world,
  layout,
  onLayout,
  onNavigate,
  onOpenTab,
  onSettings,
  onBack,
}: SidebarProps) {
  const text = useText();
  const local = localOf(useReadable(world.list));
  return (
    <nav
      id={id}
      aria-label={route.kind === "settings" ? text.settings.title : text.frame.navigation}
      inert={!shown}
      data-shown={shown}
      className={cn(
        "col-start-1 row-start-1 flex min-w-0 flex-col overflow-hidden text-sidebar-foreground",
        drawer
          ? "fixed inset-y-0 left-0 z-40 w-[min(var(--sidebar-width),85vw)] bg-(--drawer) shadow-2xl ring-1 ring-foreground/10 [backdrop-filter:var(--menu-filter)] transition-transform duration-200 data-[shown=false]:-translate-x-full"
          : "bg-(--chrome)",
      )}
    >
      <div className="titlebar titlebar-start drag" />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col outline-none",
          drawer ? "w-full" : "w-(--sidebar-width)",
        )}
        data-region="sidebar"
        tabIndex={-1}
      >
        {route.kind === "settings" ? (
          <SettingsNav
            page={route.page}
            platform={platform}
            onSettings={onSettings}
            onBack={onBack}
          />
        ) : null}
        {local === undefined ? null : (
          <ThreadSidebar
            platform={platform}
            world={world}
            local={local}
            route={route}
            layout={layout}
            hidden={route.kind === "settings"}
            clock={shown ? wallClock : null}
            onLayout={onLayout}
            onNavigate={onNavigate}
            onOpenTab={onOpenTab}
            onSettings={() => {
              onSettings("general");
            }}
            onUsage={() => {
              onSettings("usage");
            }}
          />
        )}
      </div>
    </nav>
  );
}
