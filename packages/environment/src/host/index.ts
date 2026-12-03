export { directoryEnvironmentId } from "./environment-identity";
export { checkListener } from "./listener";
export { serviceManager } from "./service-registration";
export type { ManagerRecord } from "./service-registration";
export {
  persistBootReport,
  readBootReport,
  stageReceipt,
  UpgradeCoordinator,
} from "./upgrade-coordinator";
export type { BootReport } from "./upgrade-coordinator";
export { InterfaceFilesSchema, installInterface, interfaceMatches } from "./upgrade-interface";
export type { InterfaceFile } from "./upgrade-interface";
export { applyMigrationTransaction } from "./upgrade-migration";
export { recoverUpgrade, upgradeView } from "./upgrade-state";
export type { ReleaseVerifier, UpgradeObservation, UpgradeState } from "./upgrade-state";
export {
  deniedServe,
  funnelOpen,
  missingPrerequisites,
  parseServeConfig,
  parseTailscaleStatus,
  parseTailscaleVersion,
  planServe,
  serveArguments,
  servedByUs,
  TAILSCALE_SERVE,
  tailscaleOrigin,
} from "./tailscale-serve";
