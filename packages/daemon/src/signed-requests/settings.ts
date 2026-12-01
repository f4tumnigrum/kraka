import {
  canonicalJson,
  SETTING_GENERATION_MINOR,
  settingReceiptForVersion,
  type CommandReceipt,
  type InboundSettingWrite,
  type SignedRequest,
} from "@kraka/protocol";
import {
  readProject,
  settingCommand,
  watchSettingFile,
  type EnvironmentStore,
  type LocalActor,
} from "@kraka/environment";
import type { SettingIngress } from "../work/writer-probe";
import {
  plain,
  type Offer,
  type RouteTraits,
  type SettingWatch,
  type SourceHandler,
} from "./context";

export const settingsOffer = { minor: SETTING_GENERATION_MINOR } as const satisfies Offer;
/** A write is authenticated before its payload is parsed, so it is not a plain signed request. */
export const writeTraits = {
  ...plain,
  executorChannel: "refused",
} as const satisfies RouteTraits<"settings.write">;
export function watchSettings(store: EnvironmentStore): SettingWatch {
  let watching: string | null = null,
    stopWatching: (() => void) | undefined;
  return {
    close: () => stopWatching?.(),
    update(receipt: CommandReceipt) {
      if (
        receipt.kind === "accepted" &&
        (receipt.result.kind === "settingRead" || receipt.result.kind === "settingSaved")
      ) {
        const rb = receipt.result.readback,
          context = rb.checkout ?? rb.target;
        const key = context.kind === "checkout" ? canonicalJson(context) : null;
        if (key !== watching) {
          stopWatching?.();
          watching = key;
          stopWatching = context.kind === "checkout" ? watchSettingFile(store, context) : undefined;
        }
      }
    },
  };
}
export const settings: SourceHandler<"settings.read" | "settings.write"> = (
  m,
  { principal, store, host, watch, probe, scopedTo, answerLarge },
) => {
  const local: LocalActor = {
    id: principal.id,
    environmentId: host.identity.id,
    allows: scopedTo((permission, target) => {
      if (target.kind === "project") {
        if (!readProject(store.db, target.projectId)) return false;
        host.store.provisionProject(target.projectId);
      }
      return !!host.store.ceiling(principal.id, target, permission);
    }),
  };
  const execute = () =>
    settingCommand(
      { actor: local, transaction: store, commandId: m.commandId },
      m.method,
      m.payload,
    );
  const receipt = probe.settingReply(m, execute);
  watch.update(receipt);
  answerLarge(settingReceiptForVersion(receipt, m.protocolVersion.minor));
};
