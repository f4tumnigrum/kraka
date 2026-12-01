import type { SettingsPage } from "../../navigation/route";
import { AboutPage, type AboutHost } from "./AboutPage";
import { AppearancePage, type AppearanceSettingsHost } from "./appearance/AppearancePage";
import { GeneralPage, type GeneralSettingsHost } from "./GeneralPage";
import { KeysPage, type ShortcutSettingsHost } from "./keys/KeysPage";

type SettingsHost = AboutHost & AppearanceSettingsHost & GeneralSettingsHost & ShortcutSettingsHost;
function Page({
  page,
  platform,
}: {
  readonly page: SettingsPage;
  readonly platform: SettingsHost;
}) {
  switch (page) {
    case "general":
      return <GeneralPage platform={platform} />;
    case "appearance":
      return <AppearancePage platform={platform} />;
    case "keys":
      return <KeysPage platform={platform} />;
    case "about":
      return <AboutPage platform={platform} />;
  }
}

export function SettingsView({
  page,
  platform,
}: {
  readonly page: SettingsPage;
  readonly platform: SettingsHost;
}) {
  return (
    <div className="page-viewport">
      <div className="mx-auto flex w-full max-w-[720px] min-w-0 flex-col gap-3 px-4 pt-8 pb-14 sm:px-6">
        <Page page={page} platform={platform} />
      </div>
    </div>
  );
}
