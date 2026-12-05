import { type PagePath, parsePath, pathOf, settingsPages } from "@kraka/interface-core";

export type { SettingsPage } from "@kraka/interface-core";

export type Route = PagePath;

export { pathOf, settingsPages };

export const parseRoute = parsePath;
