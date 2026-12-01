import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter } from "@kraka/adapter-replay";
import {
  ExecutorInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type NativeRootTurnId,
  type NativeSessionId,
} from "@kraka/protocol";
import {
  bindExecutorAdapter,
  OwnedChild,
  type ActionPermit,
  type AdapterCallResult,
  type AdapterCapability,
  type AdapterCommand,
  type AdapterEventEnvelope,
  type AdapterInstance,
  type AdapterSession,
  type ChildBinding,
  type ExecutorFamily,
  type FamilyProbe,
  type InstanceServiceCommand,
  type InstanceServiceResult,
  type InvocationResult,
  type ProviderAdapter,
  type SessionInvocationResult,
} from "@kraka/environment";
import { codexFamily } from "@kraka/adapter-codex";
import { readLines } from "@kraka/adapter-codex/testing";

const ended = v.object({
  event: v.literal("ended"),
  session: v.string(),
  root: v.string(),
  outcome: v.picklist(["completed", "stopped"]),
  at: v.number(),
});
type Shared = {
  child: Bun.Subprocess<"pipe", "pipe", "inherit">;
  owned: OwnedChild;
  sessions: Map<NativeSessionId, Handle>;
  reader: Promise<void>;
};
type Handle = {
  shared: Shared;
  attemptId: AttemptId;
  binding: ChildBinding;
  root: NativeRootTurnId | null;
  events: AdapterEventEnvelope<"codex">["payload"][];
  wake: ReturnType<typeof Promise.withResolvers<void>>;
  closed: boolean;
  unbind: () => void;
};
type Session = AdapterSession<"codex", Handle>;
/** A stand-in family whose sessions all run in one native child, owned through the product process owner. */
export const sharedChildFamily: ExecutorFamily = {
  family: "codex",
  // Stands in for Codex, so it is treated as Codex is.
  traits: codexFamily.traits,
  supports: () => true,
  async probe(reg, _cwd, env) {
    const fixture = await createReplayAdapter().capabilities({
      family: "replay",
      instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
    });
    if (fixture.kind !== "ok") throw Error("No base capability declaration");
    const instance = { family: "codex" as const, instanceId: reg.instanceId };
    const native = { kind: "native" as const };
    const declaration = {
      ...fixture.value,
      family: instance.family,
      matrix: { ...fixture.value.matrix, stopRound: native },
    };
    let shared: Shared | null = null,
      generation = 0;
    function child() {
      if (shared) return shared;
      const spawned = Bun.spawn([process.execPath, join(import.meta.dir, "force-stop-peer.ts")], {
        env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      const sessions = new Map<NativeSessionId, Handle>();
      const next: Shared = {
        child: spawned,
        owned: new OwnedChild(spawned, ++generation),
        sessions,
        reader: readLines(spawned.stdout, (line) => {
          const frame = v.parse(ended, JSON.parse(line));
          const handle = sessions.get(v.parse(NativeSessionIdSchema, frame.session));
          if (!handle || handle.root !== frame.root) throw Error("Foreign native end");
          handle.events.push({
            kind: "roundEnded",
            attemptId: handle.attemptId,
            nativeRootTurnId: handle.root,
            endedAt: frame.at,
            endTimeEvidence: {
              source: "executorReported",
              executorEndedAt: frame.at,
              environmentObservedAt: Date.now(),
            },
            outcome: { reason: frame.outcome, nativeReason: frame.outcome },
          });
          handle.wake.resolve();
        }).catch(() => {}),
      };
      shared = next;
      return next;
    }
    const send = (handle: Handle, frame: object) => {
      handle.shared.child.stdin.write(`${JSON.stringify(frame)}\n`);
      return handle.shared.child.stdin.flush();
    };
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
        _permit: ActionPermit<"codex", AdapterCapability>,
        cmd: AdapterCommand,
      ): Promise<
        AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>
      > {
        const denied = (reason: "unsupported" | "invalidState") =>
          ({ kind: "rejected", reason, message: null }) as const;
        if (!("handle" in target)) return denied("unsupported");
        const handle = target.handle,
          session = handle.binding.sessionId;
        if (cmd.kind === "forceStop") {
          if (handle.attemptId !== cmd.attemptId || handle.root !== cmd.root)
            return denied("invalidState");
          const action = handle.shared.owned.force({
            process: cmd.process,
            binding: handle.binding,
            dispatchId: cmd.deliveryId,
          });
          return action
            ? { kind: "ok", value: { kind: "forceStop", action } }
            : denied("invalidState");
        }
        if (handle.closed) return denied("invalidState");
        if (cmd.kind === "deliverInput") {
          handle.root = v.parse(NativeRootTurnIdSchema, crypto.randomUUID());
          await send(handle, { op: "turn", session, root: handle.root, text: cmd.input.text });
          handle.events.push({
            kind: "roundStarted",
            attemptId: handle.attemptId,
            nativeRootTurnId: handle.root,
            at: Date.now(),
          });
          handle.wake.resolve();
          return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
        }
        if (cmd.kind === "stop" && handle.root) {
          await send(handle, { op: "interrupt", session, root: handle.root });
          return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
        }
        return denied("unsupported");
      }
      const adapter: ProviderAdapter<"codex", Handle> = {
        invoke,
        capabilities: async () => ({ kind: "ok", value: declaration }),
        async open({ attemptId, resume }) {
          const owner = child();
          const nativeSessionId =
            resume ?? v.parse(NativeSessionIdSchema, "shared-" + crypto.randomUUID());
          const binding = { sessionId: nativeSessionId, attemptId };
          const handle: Handle = {
            shared: owner,
            attemptId,
            binding,
            root: null,
            events: [],
            wake: Promise.withResolvers<void>(),
            closed: false,
            unbind: owner.owned.bind(binding),
          };
          owner.sessions.set(nativeSessionId, handle);
          return { kind: "ok", value: { ...instance, nativeSessionId, epoch: epoch + 1, handle } };
        },
        async *events(session) {
          const { handle } = session;
          if (!session.nativeSessionId) return;
          for (let offset = 0; ; ) {
            const payload = handle.events[offset];
            if (payload) {
              offset++;
              yield {
                ...instance,
                sessionId: session.nativeSessionId,
                epoch: session.epoch,
                eventId: String(offset),
                payload,
              };
              if (payload.kind === "roundEnded") return;
              continue;
            }
            if (handle.closed) return;
            await handle.wake.promise;
            handle.wake = Promise.withResolvers<void>();
          }
        },
        async close(session) {
          const { handle } = session;
          if (handle.closed) return { kind: "rejected", reason: "alreadyClosed", message: null };
          handle.closed = true;
          handle.wake.resolve();
          handle.unbind();
          const owner = handle.shared;
          if (owner.sessions.get(handle.binding.sessionId) === handle)
            owner.sessions.delete(handle.binding.sessionId);
          if (!owner.sessions.size) {
            // The last session releases the child. A later session starts the next generation.
            if (shared === owner) shared = null;
            owner.owned.release();
            await owner.child.stdin.end();
            await owner.child.exited;
            await owner.reader;
          }
          return { kind: "ok", value: undefined };
        },
      };
      return bindExecutorAdapter(instance, adapter, (handle, setup) => ({
        childIdentity: () => handle.shared.owned.identity,
        update(payload, ids) {
          const mode = setup.permission.selected;
          return payload.kind === "roundStarted"
            ? {
                kind: "round.started",
                ...ids,
                nativeSessionId: handle.binding.sessionId,
                nativeRootTurnId: payload.nativeRootTurnId,
                startedAt: payload.at,
                selectedMode: mode,
                effectiveMode: mode,
                supportedModes: [mode],
                enforcement: "native",
              }
            : null;
        },
      }));
    }
    const model = { id: "gpt-5.4", options: {} };
    const discover = async (): Promise<FamilyProbe> => ({
      declaration,
      bindingContext: reg.instanceId + "-shared-child",
      retryAt: Date.now() + 300000,
      binaryVersion: "1",
      compatibilityAdvisory: null,
      versionAdvisory: null,
      models: {
        checkedAt: 1,
        models: [
          { id: model.id, slug: model.id, displayName: model.id, isDefault: true, options: {} },
        ],
      },
      selectModel: (selected) => selected ?? model,
      refresh: discover,
      driver,
    });
    return discover();
  },
};
