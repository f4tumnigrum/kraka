import * as v from "valibot";
import { codexFamily } from "@kraka/adapter-codex";
import { adapterInvoke, replayDeclaration } from "@kraka/adapter-replay/testing";
import { NativeSessionIdSchema } from "@kraka/protocol";
import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  type ProviderAdapter,
} from "@kraka/environment";
import { stateSchema, type PeerCall } from "@kraka/environment/testing";
import { peerSession, type PeerHandle } from "./peer-session";
import { tid } from "@kraka/environment/testing";
export function peerFamily(call: PeerCall): ExecutorFamily {
  return {
    family: "codex",
    // Stands in for Codex, so it is treated as Codex is.
    traits: codexFamily.traits,
    supports: () => true,
    async probe(reg, cwd) {
      const base = await replayDeclaration();
      async function discover(): Promise<FamilyProbe> {
        const state = v.parse(stateSchema, await call(reg.instanceId, { kind: "declare" }));
        const instance = { instanceId: reg.instanceId, family: "codex" as const };
        const native = { kind: "native" as const };
        const declaration = {
          ...base,
          family: instance.family,
          version: state.revision,
          readiness: {
            ...base.readiness,
            operation: {
              state: state.available ? ("yes" as const) : ("no" as const),
              verifiedAt: 1,
            },
          },
          matrix: {
            ...base.matrix,
            resumeSessionAfterProcessExit: native,
            changeModel: native,
            clearSession: native,
          },
        };
        function driver(epoch: number, live = false) {
          const invoke = adapterInvoke<"codex", PeerHandle>(async (target, cmd) => {
            if (!("handle" in target))
              return { kind: "rejected", reason: "unsupported", message: null };
            const nativeSessionId = target.nativeSessionId;
            if (cmd.kind === "deliverInput") {
              await call(reg.instanceId, { kind: "input", nativeSessionId, text: cmd.input.text });
              target.handle.sent.resolve(true);
              return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
            }
            const ack = await call(reg.instanceId, {
              kind: "invoke",
              cmd,
              nativeSessionId,
              threadId: tid,
            });
            if (cmd.kind === "nativeAction" && cmd.action === "clear")
              return {
                kind: "ok",
                value: {
                  kind: "contextOperation",
                  result: {
                    threadId: tid,
                    deliveryId: cmd.deliveryId,
                    action: "clear",
                    state: {
                      kind: "completed",
                      nativeSessionId: v.parse(NativeSessionIdSchema, ack),
                      completedAt: Date.now(),
                    },
                  },
                },
              };
            if (cmd.kind === "service" && cmd.request.kind === "handoff" && ack === "injected")
              return {
                kind: "ok",
                value: {
                  kind: "service",
                  result: {
                    kind: "injected",
                    transferId: cmd.request.transferId,
                    deliveryId: cmd.deliveryId,
                    nativeSessionId,
                  },
                },
              };
            if (cmd.kind === "service" && cmd.request.kind === "changeModel" && ack === "changed")
              return {
                kind: "ok",
                value: {
                  kind: "service",
                  result: { model: cmd.request.model, effectiveAt: "nextTurn" },
                },
              };
            return { kind: "rejected", reason: "unsafeToRetry", message: null };
          });
          const adapter: ProviderAdapter<"codex", PeerHandle> = {
            invoke,
            capabilities: async () => ({ kind: "ok", value: declaration }),
            ...peerSession(call, instance, epoch, (resume, model) => ({
              kind: live ? "handle" : "open",
              resume,
              model,
            })),
          };
          return bindExecutorAdapter(instance, adapter);
        }
        const model = { id: state.model, options: {} };
        return {
          declaration,
          bindingContext: state.instance + "-context",
          retryAt: Date.now() + 300000,
          binaryVersion: "1",
          compatibilityAdvisory: null,
          versionAdvisory: null,
          models: {
            checkedAt: state.revision,
            models: [state.model, state.model + "-new"].map((id, index) => ({
              id,
              slug: id,
              displayName: id,
              isDefault: !index,
              options: {},
            })),
          },
          selectModel: (m) =>
            !m ? model : [state.model, state.model + "-new"].includes(m.id) ? m : null,
          refresh: discover,
          driver,
          sessionTransition: {
            account: state.account,
            continuationKey: state.continuationKey,
            modelChange: "nextTurn",
            handoff: state.handoff,
            ...(state.live
              ? {
                  hasLive: (b) => !!b.nativeSessionId && b.instanceId === reg.instanceId,
                  live: async (b, attempt) => {
                    const result = await driver(b.epoch, true).open(b.nativeSessionId, attempt, {
                      workingDirectory: cwd,
                      additionalDirectories: [],
                      environment: {},
                      model,
                      permission: reg.permission,
                    });
                    return result.kind === "ok" ? result.value : null;
                  },
                }
              : {}),
          },
        };
      }
      return discover();
    },
  };
}
