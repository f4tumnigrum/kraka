import { useState, type ReactNode } from "react";
import { ConversationView } from "../../features/chat/ConversationView";
import { StartView } from "../../features/chat/StartView";
import { cn } from "../../lib/utils";
import type { Platform } from "../../platform/contract";
import { SettingsView } from "../../features/settings/SettingsView";
import { ConnectionNotice } from "../../features/pairing/ConnectionNotice";
import { HostNotice } from "./HostNotice";
import { useRecheck } from "../../features/executors/use-recheck";
import { tabPanel } from "./TabStrip";
import type { Route } from "../../navigation/route";
import { TitlebarSlot } from "../../shared/titlebar/titlebar-actions";

export interface MainProps {
  readonly route: Route;
  readonly platform: Platform;
  readonly leading: boolean;
  readonly header: ReactNode;
  readonly panel: string | null;
  readonly panelWidth: number;
  readonly onPanelWidth: (width: number) => void;
}

function View({
  route,
  platform,
  panelWidth,
  onPanelWidth,
}: Pick<MainProps, "route" | "platform" | "panelWidth" | "onPanelWidth">) {
  switch (route.kind) {
    case "home":
      return <StartView key="home" project={null} platform={platform} />;
    case "conversation":
      return (
        <ConversationView
          key={route.id}
          id={route.id}
          platform={platform}
          panelWidth={panelWidth}
          onPanelWidth={onPanelWidth}
        />
      );
    case "draft":
      return (
        <StartView
          key={`draft:${route.project ?? ""}`}
          project={route.project}
          platform={platform}
        />
      );
    case "settings":
      return (
        <SettingsView key={route.page} page={route.page} item={route.item} platform={platform} />
      );
  }
}

export function Main({
  route,
  platform,
  leading,
  header,
  panel,
  panelWidth,
  onPanelWidth,
}: MainProps) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useRecheck(platform.work);
  return (
    <main className="relative col-start-2 row-start-1 flex min-w-0 flex-col overflow-hidden">
      <div className={cn("titlebar titlebar-end drag", leading && "titlebar-lead")}>
        {header}
        <div
          ref={setSlot}
          className="mr-1 ml-auto flex min-w-0 shrink-0 items-center pl-2 empty:hidden"
          data-slot="titlebar-actions"
        />
      </div>
      <div
        className="content-card"
        data-region="main"
        tabIndex={-1}
        role={panel === null ? undefined : "tabpanel"}
        id={panel === null ? undefined : tabPanel}
        aria-labelledby={panel ?? undefined}
      >
        <HostNotice platform={platform} />
        <ConnectionNotice platform={platform} />
        <TitlebarSlot value={slot}>
          <View
            route={route}
            platform={platform}
            panelWidth={panelWidth}
            onPanelWidth={onPanelWidth}
          />
        </TitlebarSlot>
      </div>
    </main>
  );
}
