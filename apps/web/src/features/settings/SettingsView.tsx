import { cn } from "../../lib/utils";
import type { SettingsPage } from "../../navigation/route";
import { AboutPage, type AboutHost } from "./AboutPage";
import { AppearancePage, type AppearanceSettingsHost } from "./appearance/AppearancePage";
import { GeneralPage, type GeneralSettingsHost } from "./GeneralPage";
import { KeysPage, type ShortcutSettingsHost } from "./keys/KeysPage";
import { UsagePage, type UsageHost } from "../usage/UsagePage";
import { DevicesPage, type DevicesHost } from "./DevicesPage";
import { ExecutorsPage, type ExecutorsHost } from "./ExecutorsPage";

type SettingsHost = AboutHost &
  AppearanceSettingsHost &
  GeneralSettingsHost &
  ShortcutSettingsHost &
  UsageHost &
  ExecutorsHost &
  DevicesHost;
function Page({
  page,
  item,
  platform,
}: {
  readonly page: SettingsPage;
  readonly item: string | undefined;
  readonly platform: SettingsHost;
}) {
  switch (page) {
    case "general":
      return <GeneralPage platform={platform} />;
    case "appearance":
      return <AppearancePage platform={platform} />;
    case "keys":
      return <KeysPage platform={platform} />;
    case "usage":
      return <UsagePage platform={platform} />;
    case "executors":
      return <ExecutorsPage item={item} platform={platform} />;
    case "devices":
      return <DevicesPage platform={platform} />;
    case "about":
      return <AboutPage platform={platform} />;
  }
}

export function SettingsView({
  page,
  item,
  platform,
}: {
  readonly page: SettingsPage;
  readonly item?: string | undefined;
  readonly platform: SettingsHost;
}) {
  return (
    <div className="page-viewport">
      <div
        className={cn(
          "mx-auto flex w-full min-w-0 flex-col gap-3 px-4 pt-8 pb-14 sm:px-6",
          page === "executors" && item === undefined
            ? "max-w-[1180px]"
            : page === "usage"
              ? "max-w-[880px]"
              : "max-w-[720px]",
        )}
      >
        <Page page={page} item={item} platform={platform} />
      </div>
    </div>
  );
}
