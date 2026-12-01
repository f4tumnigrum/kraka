import { ChevronLeft, Info, Keyboard, Settings2, SunMoon, type LucideIcon } from "lucide-react";
import { HomeSidebar, type ConversationListHost } from "../../features/conversations/HomeSidebar";
import { cn } from "../../lib/utils";
import { SettingsSearch } from "../../features/settings/SettingsSearch";
import type { Layout, Page } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { pathOf, settingsPages, type Route, type SettingsPage } from "../../navigation/route";
import { SidebarRow } from "./SidebarRow";
import { wallClock } from "../../lib/clock";

export interface SidebarProps {
  readonly id: string;
  readonly route: Route;
  readonly shown: boolean;
  readonly drawer: boolean;
  readonly platform: ConversationListHost;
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
  about: Info,
};

function SettingsNav({
  page,
  platform,
  onSettings,
  onBack,
}: { readonly page: SettingsPage } & Pick<SidebarProps, "platform" | "onSettings" | "onBack">) {
  const text = useText();
  return (
    <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-(--sidebar-item-gap) overflow-y-auto px-2 pt-1 pb-2">
      <SidebarRow icon={ChevronLeft} label={text.settings.back} onSelect={onBack} />
      <p className="mt-(--sidebar-section-gap) px-2 pb-1 text-ui-caption font-medium text-muted-foreground">
        {text.settings.title}
      </p>
      <SettingsSearch platform={platform} onSettings={onSettings}>
        {settingsPages.map((name) => (
          <SidebarRow
            key={name}
            icon={settingsIcons[name]}
            label={text.settings[name]}
            href={pathOf({ kind: "settings", page: name })}
            selected={page === name}
            onSelect={() => {
              onSettings(name);
            }}
          />
        ))}
      </SettingsSearch>
    </div>
  );
}

export function Sidebar({
  id,
  route,
  shown,
  drawer,
  platform,
  layout,
  onLayout,
  onNavigate,
  onOpenTab,
  onSettings,
  onBack,
}: SidebarProps) {
  const text = useText();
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
        <HomeSidebar
          platform={platform}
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
        />
      </div>
    </nav>
  );
}
