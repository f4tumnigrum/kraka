import type { ReactNode } from "react";
import { ConversationView } from "../../features/chat/ConversationView";
import { StartView } from "../../features/chat/StartView";
import { cn } from "../../lib/utils";
import type { Platform } from "../../platform/contract";
import { SettingsView } from "../../features/settings/SettingsView";
import { HostNotice } from "./HostNotice";
import { tabPanel } from "./TabStrip";
import type { Route } from "../../navigation/route";

export interface MainProps {
  readonly route: Route;
  readonly platform: Platform;
  readonly leading: boolean;
  readonly header: ReactNode;
  readonly panel: string | null;
}

function View({ route, platform }: Pick<MainProps, "route" | "platform">) {
  switch (route.kind) {
    case "home":
      return <StartView key="home" project={null} platform={platform} />;
    case "conversation":
      return <ConversationView key={route.id} id={route.id} platform={platform} />;
    case "draft":
      return (
        <StartView
          key={`draft:${route.project ?? ""}`}
          project={route.project}
          platform={platform}
        />
      );
    case "settings":
      return <SettingsView key={route.page} page={route.page} platform={platform} />;
  }
}

export function Main({ route, platform, leading, header, panel }: MainProps) {
  return (
    <main className="relative col-start-2 row-start-1 flex min-w-0 flex-col overflow-hidden">
      <div className={cn("titlebar titlebar-end drag", leading && "titlebar-lead")}>{header}</div>
      <div
        className="content-card"
        data-region="main"
        tabIndex={-1}
        role={panel === null ? undefined : "tabpanel"}
        id={panel === null ? undefined : tabPanel}
        aria-labelledby={panel ?? undefined}
      >
        <HostNotice platform={platform} />
        <View route={route} platform={platform} />
      </div>
    </main>
  );
}
