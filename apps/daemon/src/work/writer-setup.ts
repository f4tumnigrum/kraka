import type { ExecutorFamily, StopClock } from "@kraka/environment";
import type { openAccessHost } from "../connection/access";
import type { QuotaOptions } from "../executor/account-quota";
import type { LoginClock } from "../executor/instance-login";
import type { PrivatePreviewRoutes } from "../preview/private-preview-routes";
import type { WriterServices } from "../signed-requests/context";
import type { GivenProbe } from "./writer-probe";

export interface WriterOptions {
  previewRoutes?: PrivatePreviewRoutes;
  accessHost?: Awaited<ReturnType<typeof openAccessHost>>;
  upgradeEnvironment?: WriterServices["upgradeEnvironment"];
  accepting?: () => boolean;
  families?: readonly ExecutorFamily[];
  recentFoldersTemporary?: readonly string[];
}
export interface WriterClocks {
  login?: LoginClock;
  stop?: StopClock;
  quota?: QuotaOptions;
}
export interface WriterSetup {
  options?: WriterOptions;
  clocks?: WriterClocks;
  probe?: GivenProbe;
}
