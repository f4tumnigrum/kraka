import type { ExecutorFamily, StopClock } from "@kraka/environment";
import type { openAccessHost } from "../connection/access";
import type { QuotaOptions } from "../executor/account-quota";
import type { LoginClock } from "../executor/instance-login";
import type { PrivatePreviewRoutes } from "../preview/private-preview-routes";
import type { WriterServices } from "../signed-requests/context";
import type { GivenProbe } from "./writer-probe";

/** What the product itself chooses for a writer. */
export interface WriterOptions {
  /** Routes for previews served to other hosts. Without them previews stay on this host. */
  previewRoutes?: PrivatePreviewRoutes;
  /** An access host the caller already holds. Without one the writer opens and closes its own. */
  accessHost?: Awaited<ReturnType<typeof openAccessHost>>;
  /** How this writer upgrades its environment. Only a service has one. */
  upgradeEnvironment?: WriterServices["upgradeEnvironment"];
  /** False while the writer must not take commands. Without it the writer always takes them. */
  accepting?: () => boolean;
  /** The executor families this writer serves, in place of the registered ones. */
  families?: readonly ExecutorFamily[];
}
/** Clocks a test replaces. The product uses the real ones. */
export interface WriterClocks {
  login?: LoginClock;
  stop?: StopClock;
  /** The quota clock, and the signal the quota refresh raises with it. */
  quota?: QuotaOptions;
}
/** Everything a caller may hand a writer when it starts. Each part is optional. */
export interface WriterSetup {
  options?: WriterOptions;
  clocks?: WriterClocks;
  probe?: GivenProbe;
}
