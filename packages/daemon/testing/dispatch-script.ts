// Test support for the executor dispatcher. A scripted family plays adapter events that a test
// wrote down, and a site calls dispatchExecutor on a temporary store in the test's own process.
// No executor and no child process is started. Tests of this package import this file directly;
// it is not one of the names in ./index.ts.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter } from "@kraka/adapter-replay";
import {
  OrdinaryStops,
  acceptFirstInput,
  bindExecutorAdapter,
  openStore,
  openWriter,
  readRound,
  readThread,
  registerProject,
  type ActionPermit,
  type AdapterCallResult,
  type AdapterCapability,
  type AdapterCommand,
  type AdapterEventEnvelope,
  type AdapterEventPayload,
  type AdapterInstance,
  type AdapterSession,
  type CapabilityDeclaration,
  type CloseReason,
  type ExecutorFamily,
  type ExecutorSession,
  type FamilyProbe,
  type InstanceServiceCommand,
  type InstanceServiceResult,
  type InvocationResult,
  type ProviderAdapter,
  type SessionInvocationResult,
  type SessionSetup,
} from "@kraka/environment";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  MessageSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  PrincipalIdSchema,
  type AdapterFamily,
  type AttemptId,
  type DeliveryId,
  type ExecutorTurnUpdate,
  type NativeRootTurnId,
  type InstancePermission,
  type NativeSessionId,
  type RoundId,
  type ThreadId,
} from "@kraka/protocol";
import type { ActiveSteers } from "../src/executor/durable-replay";
import { dispatchExecutor } from "../src/executor/durable-executor";
import { ExecutorInstances } from "../src/executor/executor-instances";

/** What a script knows about the session it plays on. */
export type ScriptContext = {
  instance: { family: AdapterFamily; instanceId: ReturnType<typeof instanceId> };
  attemptId: AttemptId;
  sessionId: NativeSessionId;
  epoch: number;
  root: NativeRootTurnId;
  /** Null until the input of the attempt was delivered. */
  deliveryId: DeliveryId | null;
  /** Settles when the session is closed. A script waits on it to keep its stream open. */
  closed: Promise<void>;
};
/** A payload goes out in the envelope of the session. An envelope part replaces that of the session. */
export type ScriptedEvent =
  | AdapterEventPayload
  | { payload: AdapterEventPayload; envelope: Partial<Omit<AdapterEventEnvelope, "payload">> };
type Events = Iterable<ScriptedEvent> | AsyncIterable<ScriptedEvent>;
type Invoked = AdapterCallResult<InvocationResult> | undefined;

export type Script = {
  /**
   * The family this one stands in for. Everything but supports and probe is taken from it, so a
   * registered family keeps whatever the dispatcher reads off it.
   */
  base: ExecutorFamily;
  declare?: (declaration: CapabilityDeclaration) => CapabilityDeclaration;
  view?: (context: ScriptContext, setup: SessionSetup) => ExecutorSession["view"];
  /** Replaces the native session an open returns, or refuses it. */
  open?: (input: {
    resume: NativeSessionId | null;
    epoch: number;
  }) => AdapterCallResult<{ nativeSessionId: NativeSessionId | null; epoch: number }> | undefined;
  /** Answers a command. Undefined leaves the default: an input is written, the rest is unsupported. */
  invoke?: (command: AdapterCommand, context: ScriptContext) => Invoked | Promise<Invoked>;
  /** Events the session has before any input is written. */
  early?: (context: ScriptContext) => Events;
  /** Events after the input was written. The stream ends with them. */
  events?: (context: ScriptContext) => Events;
  /** Changes what a probe of the family reports, such as the account its quota is metered under. */
  probe?: (probe: FamilyProbe) => FamilyProbe;
};
/** A family a test built itself, with the instance ID its adapter expects. */
export type OwnFamily = { family: ExecutorFamily; instance: string };

const instanceId = (id: string) => v.parse(ExecutorInstanceIdSchema, id);
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
export const scriptedSession = v.parse(NativeSessionIdSchema, "scripted-session");
export const scriptedRoot = v.parse(NativeRootTurnIdSchema, "scripted-root");

type Handle = {
  context: ScriptContext;
  written: ReturnType<typeof Promise.withResolvers<void>>;
  closed: ReturnType<typeof Promise.withResolvers<void>>;
};
export type ScriptLog = {
  opened: { resume: NativeSessionId | null; attemptId: AttemptId }[];
  commands: AdapterCommand[];
  closed: CloseReason[];
};

/** A family that opens one scripted native session per attempt and plays the script on it. */
export async function scriptedFamily(script: Script, log: ScriptLog): Promise<ExecutorFamily> {
  const name = script.base.family;
  const sample = await createReplayAdapter().capabilities({
    family: "replay",
    instanceId: instanceId("replay"),
  });
  if (sample.kind !== "ok") throw Error("Missing fixture declaration");
  const base: CapabilityDeclaration = { ...sample.value, family: name };
  const declaration = script.declare?.(base) ?? base;
  return {
    ...script.base,
    supports: () => true,
    async probe(reg) {
      const scripted: FamilyProbe = {
        declaration,
        bindingContext: reg.instanceId,
        retryAt: Date.now() + 600_000,
        binaryVersion: null,
        models: null,
        compatibilityAdvisory: null,
        versionAdvisory: null,
        selectModel: () => ({ id: "test", options: {} }),
        refresh: async () => probe,
        driver(previousEpoch) {
          const instance = { family: name, instanceId: reg.instanceId };
          type Session = AdapterSession<typeof name, Handle>;
          async function invoke<C extends InstanceServiceCommand>(
            target: AdapterInstance<typeof name>,
            permit: ActionPermit<typeof name, C["capability"]>,
            cmd: C,
          ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
          async function invoke<C extends AdapterCommand>(
            target: Session,
            permit: ActionPermit<typeof name, C["capability"]>,
            cmd: C,
          ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
          async function invoke(
            target: Session | AdapterInstance<typeof name>,
            _permit: ActionPermit<typeof name, AdapterCapability>,
            cmd: AdapterCommand,
          ): Promise<
            AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>
          > {
            if (!("handle" in target))
              return { kind: "rejected", reason: "unsupported", message: null };
            const { context, written } = target.handle;
            log.commands.push(cmd);
            if (cmd.kind === "deliverInput") context.deliveryId = cmd.deliveryId;
            const scripted = await script.invoke?.(cmd, context);
            if (cmd.kind === "deliverInput") written.resolve();
            if (scripted) return scripted;
            if (cmd.kind === "deliverInput")
              return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
            return { kind: "rejected", reason: "unsupported", message: null };
          }
          const adapter: ProviderAdapter<typeof name, Handle> = {
            capabilities: async () => ({ kind: "ok", value: declaration }),
            invoke,
            async open({ attemptId, resume }) {
              log.opened.push({ resume, attemptId });
              const opened = script.open?.({ resume, epoch: previousEpoch + 1 }) ?? {
                kind: "ok" as const,
                value: { nativeSessionId: resume ?? scriptedSession, epoch: previousEpoch + 1 },
              };
              if (opened.kind === "rejected") return opened;
              const { nativeSessionId, epoch } = opened.value;
              const closed = Promise.withResolvers<void>();
              return {
                kind: "ok",
                value: {
                  ...instance,
                  epoch,
                  nativeSessionId,
                  handle: {
                    context: {
                      instance,
                      attemptId,
                      sessionId: nativeSessionId ?? scriptedSession,
                      epoch,
                      root: scriptedRoot,
                      deliveryId: null,
                      closed: closed.promise,
                    },
                    written: Promise.withResolvers<void>(),
                    closed,
                  },
                },
              };
            },
            async *events(session) {
              const { context, written } = session.handle;
              let count = 0;
              const envelope = (event: ScriptedEvent): AdapterEventEnvelope<typeof name> => ({
                ...instance,
                sessionId: context.sessionId,
                epoch: context.epoch,
                eventId: String(++count),
                ...("envelope" in event ? event.envelope : {}),
                family: name,
                payload: "envelope" in event ? event.payload : event,
              });
              if (script.early)
                for await (const event of script.early(context)) yield envelope(event);
              await written.promise;
              if (script.events)
                for await (const event of script.events(context)) yield envelope(event);
            },
            async close(session, reason) {
              log.closed.push(reason);
              // A stream that still waits for its input ends with the session.
              session.handle.written.resolve();
              session.handle.closed.resolve();
              return { kind: "ok", value: undefined };
            },
          };
          return bindExecutorAdapter(instance, adapter, (handle, setup) =>
            script.view ? script.view(handle.context, setup) : {},
          );
        },
      };
      const probe = script.probe?.(scripted) ?? scripted;
      return probe;
    },
  };
}

type DispatchOptions = {
  isCurrent?: () => boolean;
  signal?: AbortSignal;
  prepared?: Parameters<typeof dispatchExecutor>[8];
  now?: () => number;
  quota?: Parameters<typeof dispatchExecutor>[10];
  usageCommitted?: Parameters<typeof dispatchExecutor>[11];
  toolHost?: Parameters<typeof dispatchExecutor>[12];
  resumed?: Parameters<typeof dispatchExecutor>[13];
};

/**
 * A writer with one project and one configured instance of the family. `start` files a thread's
 * first input as the product does, and `dispatch` hands its round to dispatchExecutor.
 */
export async function dispatchSite(
  source: Script | OwnFamily,
  permission: InstancePermission = { ceiling: "ask", selected: "ask" },
) {
  const dir = mkdtempSync(join(tmpdir(), "kraka-dispatch-"));
  const projectPath = join(dir, "project");
  mkdirSync(projectPath);
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error("Writer required");
  const store = openStore(lock.lease);
  const actor = {
    id: v.parse(PrincipalIdSchema, "owner"),
    environmentId: lock.lease.environmentId,
    allows: () => true,
  };
  const log: ScriptLog = { opened: [], commands: [], closed: [] };
  const family = "family" in source ? source.family : await scriptedFamily(source, log);
  const instances = new ExecutorInstances(store, [family]);
  const stops = new OrdinaryStops(store);
  const steers: ActiveSteers = new Map();
  const registered = registerProject({
    transaction: store,
    environmentId: actor.environmentId,
    actor,
    commandId: command(),
    realPath: projectPath,
  });
  if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
    throw Error("Project registration failed");
  const projectId = registered.result.project.id;
  const instance = instanceId("family" in source ? source.instance : "scripted");
  const configured = instances.configure(
    { actor, commandId: command(), transaction: store },
    {
      expectedVersion: null,
      registration: {
        family: family.family,
        instanceId: instance,
        displayName: "Scripted",
        enabled: true,
        driver: {
          executable: null,
          endpoint: null,
          configurationRoot: null,
          historyRoot: null,
          variables: {},
        },
        credential: null,
        model: null,
        permission,
      },
    },
  );
  if (configured.kind !== "accepted") throw Error("Instance configuration failed");

  /** Files the first input of a new thread. Nothing is dispatched. */
  async function start(text = "scripted input") {
    const entry = await instances.lookup(instance, actor.id, projectId);
    const chosen = instances.select(entry, undefined);
    if (!chosen) throw Error("Scripted instance cannot be selected");
    const receipt = acceptFirstInput({
      verifiedActor: actor,
      commandId: command(),
      threadStart: {
        instanceId: instance,
        projectId,
        worktreeId: null,
        content: { text, attachments: [], references: [] },
      },
      transaction: store,
      validate: () => null,
      selected(roundId) {
        store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
          roundId,
          chosen.reg.instanceId,
          chosen.reg.version,
          JSON.stringify(chosen.model),
        ]);
      },
    });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "threadStarted")
      throw Error("Scripted thread was refused");
    return receipt.result;
  }
  /** The selection the product would dispatch this thread's next round with. */
  async function selection(threadId: ThreadId) {
    const saved = instances.forThread(threadId);
    const thread = readThread(store.db, threadId);
    if (!saved || !thread) throw Error("Missing scripted thread");
    const selected = await instances.resolve(saved, actor.id, thread);
    if (!selected) throw Error("Scripted instance cannot be resolved");
    return selected;
  }
  const round = (id: RoundId) => {
    const found = readRound(store.db, id);
    if (!found) throw Error("Missing scripted round");
    return found;
  };
  /** Runs dispatchExecutor on the round and returns every update it emitted, in order. */
  async function dispatch(
    started: { threadId: ThreadId; roundId: RoundId },
    options: DispatchOptions = {},
  ) {
    const emitted: ExecutorTurnUpdate[] = [];
    const selected = await selection(started.threadId);
    await dispatchExecutor(
      store,
      round(started.roundId),
      selected,
      options.isCurrent ?? (() => true),
      (update) => emitted.push(update),
      options.signal ?? new AbortController().signal,
      stops,
      steers,
      options.prepared,
      options.now,
      options.quota,
      options.usageCommitted,
      options.toolHost,
      options.resumed,
    );
    return emitted;
  }
  return {
    store,
    actor,
    instances,
    instance,
    projectId,
    projectPath,
    stops,
    steers,
    log,
    start,
    selection,
    dispatch,
    round,
    /**
     * How many rows each table holds. A test compares two of these to say which tables a dispatch
     * wrote to. The full-text index keeps its own bookkeeping tables, which are left out.
     */
    tables() {
      const counts: Record<string, number> = {};
      for (const { name } of store.db
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'search_text%' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all())
        counts[name] =
          store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM "${name}"`).get()?.n ?? 0;
      return counts;
    },
    /** One JSON column of every row of a table, parsed, in insertion order. */
    rows(table: string, column = "data"): unknown[] {
      return store.db
        .query<{ value: string }, []>(`SELECT "${column}" AS value FROM "${table}" ORDER BY rowid`)
        .all()
        .map((row) => JSON.parse(row.value));
    },
    /** The executor-authored messages of a round, oldest first. */
    messages(id: RoundId) {
      return store.db
        .query<{ data: string }, [string]>(
          "SELECT data FROM messages WHERE json_extract(data,'$.roundId')=? AND json_extract(data,'$.author.kind')='executor' ORDER BY rowid",
        )
        .all(id)
        .map((row) => v.parse(MessageSchema, JSON.parse(row.data)));
    },
    async close() {
      stops.close();
      await instances.close();
      store.db.close(true);
      lock.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export type DispatchSite = Awaited<ReturnType<typeof dispatchSite>>;

/** The tables whose row count differs between two counts, with the difference. */
export function tableChanges(before: Record<string, number>, after: Record<string, number>) {
  const changed: Record<string, number> = {};
  for (const [name, count] of Object.entries(after))
    if (count !== (before[name] ?? 0)) changed[name] = count - (before[name] ?? 0);
  return changed;
}
