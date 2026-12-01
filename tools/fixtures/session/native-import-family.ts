import { readFileSync } from "node:fs";
import * as v from "valibot";
import { codexFamily } from "@kraka/adapter-codex";
import { createReplayAdapter } from "@kraka/adapter-replay";
import {
  ExecutorInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
} from "@kraka/protocol";
import {
  bindExecutorAdapter,
  type ActionPermit,
  type AdapterCallResult,
  type AdapterCapability,
  type AdapterCommand,
  type AdapterInstance,
  type AdapterSession,
  type ExecutorFamily,
  type FamilyProbe,
  type InstanceServiceCommand,
  type InstanceServiceResult,
  type InvocationResult,
  type NativeDiscoveryPage,
  type ProviderAdapter,
  type SessionInvocationResult,
} from "@kraka/environment";
import { stateSchema, type PeerCall } from "@kraka/environment/testing";

const seedSchema = v.object({
  sessions: v.array(
    v.object({
      id: v.string(),
      directory: v.string(),
      messages: v.array(
        v.object({
          id: v.string(),
          role: v.picklist(["user", "assistant"]),
          text: v.string(),
          at: v.nullable(v.number()),
        }),
      ),
    }),
  ),
});
export type FixtureHistoryCall = {
  kind: "list" | "load";
  instance: string;
  project: string;
  account: string;
  session: string | null;
};
/**
 * A handoff-capable executor family whose native conversations live in peer processes.
 * History is read from a seed file on disk. The controller can sign a different account in.
 */
export function historyPeerFamily(
  call: PeerCall,
  seedFile: string,
  control: { account: Map<string, string>; calls: FixtureHistoryCall[] },
): ExecutorFamily {
  return {
    family: "codex",
    // Stands in for Codex, so it is treated as Codex is.
    traits: codexFamily.traits,
    supports: () => true,
    async probe(reg, cwd) {
      const base = await createReplayAdapter().capabilities({
        family: "replay",
        instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
      });
      if (base.kind !== "ok") throw Error("No base capability declaration");
      const declared = base.value;
      const instance = { instanceId: reg.instanceId, family: "codex" as const };
      const native = { kind: "native" as const };
      async function discover(): Promise<FamilyProbe> {
        const state = v.parse(stateSchema, await call(reg.instanceId, { kind: "declare" }));
        const account = control.account.get(reg.instanceId) ?? state.account;
        const usable = { state: state.available ? "yes" : "no", verifiedAt: 1 } as const;
        const declaration = {
          ...declared,
          family: instance.family,
          version: state.revision,
          readiness: { ...declared.readiness, operation: usable },
          matrix: {
            ...declared.matrix,
            resumeSessionAfterProcessExit: native,
            readHistory: native,
          },
          permission: { ...declared.permission, modes: ["ask"] },
        };
        type Handle = {
          attemptId: AttemptId;
          sent: ReturnType<typeof Promise.withResolvers<boolean>>;
        };
        type Session = AdapterSession<"codex", Handle>;
        function history(
          request: Extract<InstanceServiceCommand, { capability: "readHistory" }>["request"],
        ): AdapterCallResult<NativeDiscoveryPage> {
          const seed = v.parse(seedSchema, JSON.parse(readFileSync(seedFile, "utf8")));
          control.calls.push({
            kind: request.session === null ? "list" : "load",
            instance: reg.instanceId,
            project: request.projectId,
            account,
            session: request.session,
          });
          const counts = { account, skipped: 0, scannedBytes: 128, next: null };
          const summary = (s: (typeof seed.sessions)[number]) => ({
            nativeSessionId: v.parse(NativeSessionIdSchema, s.id),
            directory: s.directory,
            historySource: seedFile,
            title: s.messages[0]?.text.slice(0, 60) ?? null,
            createdAt: s.messages[0]?.at ?? null,
            updatedAt: s.messages.at(-1)?.at ?? null,
          });
          if (request.session === null)
            return {
              kind: "ok",
              value: { kind: "sessions", ...counts, sessions: seed.sessions.map(summary) },
            };
          const found = seed.sessions.find((s) => s.id === request.session);
          return found
            ? {
                kind: "ok",
                value: {
                  kind: "messages",
                  ...counts,
                  session: summary(found),
                  messages: found.messages,
                },
              }
            : { kind: "rejected", reason: "notFound", message: null };
        }
        function driver(epoch: number) {
          async function invoke<C extends InstanceServiceCommand>(
            i: AdapterInstance<"codex">,
            p: ActionPermit<"codex", C["capability"]>,
            c: C,
          ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
          async function invoke<C extends AdapterCommand>(
            s: Session,
            p: ActionPermit<"codex", C["capability"]>,
            c: C,
          ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
          async function invoke(
            target: Session | AdapterInstance<"codex">,
            _p: ActionPermit<"codex", AdapterCapability>,
            cmd: AdapterCommand,
          ): Promise<
            AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>
          > {
            if (!("handle" in target)) {
              if (cmd.kind !== "service" || cmd.request.kind !== "discover")
                return { kind: "rejected", reason: "unsupported", message: null };
              const page = history(cmd.request);
              return page.kind === "ok"
                ? { kind: "ok", value: { kind: "service", result: page.value } }
                : page;
            }
            const nativeSessionId = target.nativeSessionId;
            if (cmd.kind === "deliverInput") {
              await call(reg.instanceId, { kind: "input", nativeSessionId, text: cmd.input.text });
              target.handle.sent.resolve(true);
              return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
            }
            const ack = await call(reg.instanceId, { kind: "invoke", cmd, nativeSessionId });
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
            return { kind: "rejected", reason: "unsafeToRetry", message: null };
          }
          const adapter: ProviderAdapter<"codex", Handle> = {
            invoke,
            capabilities: async () => ({ kind: "ok", value: declaration }),
            async open({ attemptId, resume, setup }) {
              const id = await call(reg.instanceId, {
                kind: "open",
                resume,
                model: setup.model.id,
                account,
              });
              return {
                kind: "ok",
                value: {
                  ...instance,
                  nativeSessionId: v.parse(NativeSessionIdSchema, id),
                  epoch: epoch + 1,
                  handle: { attemptId, sent: Promise.withResolvers<boolean>() },
                },
              };
            },
            async *events(session) {
              if (!session.nativeSessionId) return;
              await call(reg.instanceId, {
                kind: "subscribe",
                nativeSessionId: session.nativeSessionId,
              });
              if (!(await session.handle.sent.promise)) return;
              const root = v.parse(NativeRootTurnIdSchema, `root-${session.handle.attemptId}`),
                common = { ...instance, sessionId: session.nativeSessionId, epoch: session.epoch },
                attemptId = session.handle.attemptId;
              yield {
                ...common,
                eventId: "1",
                payload: { kind: "roundStarted", attemptId, nativeRootTurnId: root, at: 1 },
              };
              yield {
                ...common,
                eventId: "2",
                payload: {
                  kind: "roundEnded",
                  attemptId,
                  nativeRootTurnId: root,
                  endedAt: 2,
                  endTimeEvidence: {
                    source: "executorReported",
                    executorEndedAt: 2,
                    environmentObservedAt: null,
                  },
                  outcome: { reason: "completed", nativeReason: null },
                },
              };
            },
            async close(s) {
              s.handle.sent.resolve(false);
              return { kind: "ok", value: undefined };
            },
          };
          return bindExecutorAdapter(instance, adapter);
        }
        const model = { id: state.model, options: {} };
        return {
          declaration,
          bindingContext: `${state.instance}-${account}-context`,
          retryAt: Date.now() + 300_000,
          binaryVersion: "1",
          compatibilityAdvisory: null,
          versionAdvisory: null,
          models: {
            checkedAt: state.revision,
            models: [
              {
                id: state.model,
                slug: state.model,
                displayName: state.model,
                isDefault: true,
                options: {},
              },
            ],
          },
          selectModel: (m) => (!m ? model : m.id === state.model ? m : null),
          refresh: discover,
          driver,
          sessionTransition: {
            account,
            continuationKey: `${state.continuationKey}:${cwd}`,
            modelChange: null,
            handoff: state.handoff,
          },
        };
      }
      return discover();
    },
  };
}
