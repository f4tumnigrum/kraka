import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter } from "@kraka/adapter-replay";
import {
  bindExecutorAdapter,
  OrdinaryStops,
  openStore,
  openWriter,
  registerProject,
  readRound,
  savedBinding,
  type AdapterCommand,
  type AdapterCallResult,
  type AdapterSession,
  type AdapterInstance,
  type ActionPermit,
  type AdapterCapability,
  type InstanceServiceCommand,
  type InstanceServiceResult,
  type SessionInvocationResult,
  type ExecutorFamily,
  type FamilyProbe,
  type ProviderAdapter,
  type InvocationResult,
} from "@kraka/environment";
import {
  CommandIdSchema,
  MessageIdSchema,
  REQUEST_METHODS,
  PrincipalIdSchema,
  HostInstanceIdSchema,
  ExecutorInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type MessageId,
} from "@kraka/protocol";
import { codex, pi } from "./registry";
import { ExecutorInstances } from "../executor/executor-instances";
import { DevelopmentPortDiscovery } from "../preview/port-discovery";
import { openAccessHost } from "../connection/access";
import { threadWork } from "../work/thread-work";

const nativeSessionId = v.parse(NativeSessionIdSchema, "fixture-session");
const root = v.parse(NativeRootTurnIdSchema, "fixture-root");
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
function steerProbe() {
  return {
    working: Promise.withResolvers<void>(),
    input: Promise.withResolvers<MessageId>(),
    release: Promise.withResolvers<void>(),
    consumed: Promise.withResolvers<void>(),
    replay: Promise.withResolvers<void>(),
    replayed: Promise.withResolvers<void>(),
  };
}
async function testFamily(log: string[], steer?: ReturnType<typeof steerProbe>) {
  const name = steer ? codex.family : "pi";
  const sample = await createReplayAdapter().capabilities({
    family: "replay",
    instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
  });
  if (sample.kind !== "ok") throw Error("Missing fixture declaration");
  const declaration = {
    ...sample.value,
    family: name,
    steering: steer
      ? {
          ...sample.value.steering,
          insertCurrent: {
            support: { kind: "native" },
            readReceipt: "yes",
            accepts: ["text"],
          } as const,
        }
      : sample.value.steering,
    matrix: { ...sample.value.matrix, readHistory: { kind: "native" as const } },
  };
  const family: ExecutorFamily = {
    family: name,
    traits: steer ? codex.traits : pi.traits,
    supports: (r) => r.driver.endpoint === null,
    async probe(reg) {
      const probe: FamilyProbe = {
        declaration,
        bindingContext: reg.instanceId,
        retryAt: Date.now() + 60000,
        binaryVersion: null,
        models: null,
        compatibilityAdvisory: null,
        versionAdvisory: null,
        selectModel: () => ({ id: "test", options: {} }),
        refresh: async () => probe,
        driver(epoch) {
          const instance = { family: name, instanceId: reg.instanceId };
          type Handle = {
            attempt: AttemptId;
            sent: ReturnType<typeof Promise.withResolvers<void>>;
            history: boolean;
          };
          type Session = AdapterSession<typeof name, Handle>;
          async function invoke<C extends InstanceServiceCommand>(
            i: AdapterInstance<typeof name>,
            p: ActionPermit<typeof name, C["capability"]>,
            c: C,
          ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
          async function invoke<C extends AdapterCommand>(
            s: Session,
            p: ActionPermit<typeof name, C["capability"]>,
            c: C,
          ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
          async function invoke(
            target: Session | AdapterInstance<typeof name>,
            _p: ActionPermit<typeof name, AdapterCapability>,
            c: AdapterCommand,
          ): Promise<
            AdapterCallResult<InvocationResult | InstanceServiceResult<InstanceServiceCommand>>
          > {
            if ("handle" in target) {
              if (c.kind === "steer" && steer) {
                steer.input.resolve(c.input.id);
                return { kind: "ok", value: { kind: "written", deliveryId: c.deliveryId } };
              }
              if (c.kind === "deliverInput") {
                log.push(c.input.text);
                target.handle.sent.resolve();
                return { kind: "ok", value: { kind: "written", deliveryId: c.deliveryId } };
              }
              if (
                c.kind === "nativeAction" &&
                c.action === "readHistory" &&
                c.target === root &&
                target.handle.history
              ) {
                log.push("read original root");
                target.handle.sent.resolve();
                return { kind: "ok", value: { kind: "history", rows: [root], next: null } };
              }
            }
            return { kind: "rejected", reason: "unsupported", message: null };
          }
          const adapter: ProviderAdapter<typeof name, Handle> = {
            capabilities: async () => ({ kind: "ok", value: declaration }),
            invoke,
            async open({ attemptId, resume }) {
              if (resume !== null && resume !== nativeSessionId)
                throw Error("Wrong native session");
              log.push(resume ?? "open");
              return {
                kind: "ok",
                value: {
                  ...instance,
                  epoch: epoch + 1,
                  nativeSessionId,
                  handle: {
                    attempt: attemptId,
                    sent: Promise.withResolvers<void>(),
                    history: resume !== null,
                  },
                },
              };
            },
            async *events(s) {
              await s.handle.sent.promise;
              const common = {
                ...instance,
                epoch: s.epoch,
                sessionId: nativeSessionId,
                eventId: "1",
              };
              const attemptId = s.handle.attempt;
              if (!s.handle.history) {
                yield {
                  ...common,
                  payload: { kind: "roundStarted", attemptId, nativeRootTurnId: root, at: 10 },
                };
                if (steer) {
                  steer.working.resolve();
                  const messageId = await steer.input.promise;
                  await steer.release.promise;
                  const event = {
                    ...common,
                    eventId: "read",
                    payload: { kind: "steerRead" as const, attemptId, messageId },
                  };
                  yield event;
                  steer.consumed.resolve();
                  await steer.replay.promise;
                  yield event;
                  steer.replayed.resolve();
                }
              } else
                yield {
                  ...common,
                  payload: {
                    kind: "roundEnded",
                    attemptId,
                    nativeRootTurnId: root,
                    endedAt: 20,
                    endTimeEvidence: {
                      source: "environmentObserved",
                      executorEndedAt: null,
                      environmentObservedAt: 20,
                    },
                    outcome: { reason: "completed", nativeReason: null },
                  },
                };
            },
            async close() {
              return { kind: "ok", value: undefined };
            },
          };
          return bindExecutorAdapter(instance, adapter);
        },
      };
      return probe;
    },
  };
  return family;
}

async function exerciseFamily(steer?: ReturnType<typeof steerProbe>) {
  const dir = mkdtempSync(join(tmpdir(), "kraka-family-"));
  const projectPath = join(dir, "project");
  mkdirSync(projectPath);
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 1000,
  );
  if (lock.kind !== "writer") throw Error("Writer required");
  const host = await openAccessHost(dir);
  const actor = {
    id: v.parse(PrincipalIdSchema, "owner"),
    environmentId: lock.lease.environmentId,
    allows: () => true,
  };
  const log: string[] = [];
  const family = await testFamily(log, steer);
  const open = () => {
    const store = openStore(lock.lease);
    const instances = new ExecutorInstances(store, [family]);
    const work = threadWork(
      store,
      host,
      actor,
      {
        executors: instances,
        stops: new OrdinaryStops(store),
        portDiscovery: new DevelopmentPortDiscovery(store),
      },
      null,
    );
    return {
      store,
      instances,
      work,
      async close() {
        await work.close();
        await instances.close();
        store.db.close(true);
      },
    };
  };
  let site = open();
  try {
    const project = registerProject({
      transaction: site.store,
      environmentId: actor.environmentId,
      actor,
      commandId: command(),
      realPath: projectPath,
    });
    if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
      throw Error("Project registration failed");
    const projectId = project.result.project.id;
    const instanceId = v.parse(ExecutorInstanceIdSchema, "test-family");
    const registration = {
      family: family.family,
      instanceId,
      displayName: "Fixture",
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
      permission: { ceiling: "ask" as const, selected: "ask" as const },
    };
    const ctx = () => ({ actor, commandId: command(), transaction: site.store });
    expect(
      site.instances.configure(ctx(), {
        expectedVersion: null,
        registration: { ...registration, family: "acp" },
      }),
    ).toMatchObject({ kind: "rejected", failure: { kind: "unsupported" } });
    expect(site.instances.configure(ctx(), { expectedVersion: null, registration })).toMatchObject({
      kind: "accepted",
    });
    const start = await site.work.startThread(actor, {
      commandId: command(),
      payload: {
        instanceId,
        projectId,
        worktreeId: null,
        content: { text: "fixture input", attachments: [], references: [] },
      },
    });
    if (start.kind !== "accepted" || start.result.kind !== "threadStarted")
      throw Error("Test thread was refused");
    const { roundId, threadId } = start.result;
    if (steer) {
      site.work.schedule(threadId, start.commandId);
      await steer.working.promise;
      const round = () => readRound(site.store.db, roundId);
      const attemptId = start.result.attemptId;
      const submitted = Promise.withResolvers<void>();
      const unsubscribe = site.store.sync.subscribe(() => {
        if (round()?.steering?.some((s) => s.submission === "submitted")) submitted.resolve();
      });
      try {
        const cmd = v.parse(REQUEST_METHODS.steerInput.schema, {
          kind: "signedRequest",
          protocolVersion: { major: 1, minor: 1 },
          environmentId: actor.environmentId,
          connectionId: "test",
          challengeId: "test",
          challenge: "A".repeat(43),
          signer: { kind: "device", deviceId: "test", keyId: "test" },
          sequence: 1,
          commandId: command(),
          method: "input.steer",
          payload: {
            threadId,
            attemptId,
            mode: "insertCurrent",
            content: { text: "fixture input", references: [], attachments: [] },
          },
          signature: "A".repeat(86),
        });
        const scheduled = site.work.steerInput(actor, cmd);
        if (scheduled.kind !== "accepted" || scheduled.result.kind !== "inputScheduled")
          throw Error("Steer refused");
        const { messageId } = scheduled.result;
        expect(await steer.input.promise).toBe(messageId);
        await submitted.promise;
        const stored = () => round()?.steering?.find((s) => s.messageId === messageId);
        expect(stored()).toMatchObject({ attemptId, submission: "submitted", state: "pending" });
        steer.release.resolve();
        await steer.consumed.promise;
        expect(stored()?.state).toBe("completed");
        const version = round()?.version;
        steer.replay.resolve();
        await steer.replayed.promise;
        expect(round()?.version).toBe(version);
      } finally {
        unsubscribe();
      }
      return;
    }
    async function phase(kind: "unobserved" | "finished", act: () => void) {
      const seen = Promise.withResolvers<void>();
      const unsub = site.store.sync.subscribe(() => {
        if (readRound(site.store.db, roundId)?.attempt.phase.kind === kind) seen.resolve();
      });
      try {
        act();
        await seen.promise;
      } finally {
        unsub();
      }
    }
    await phase("unobserved", () => site.work.schedule(threadId, start.commandId));
    await site.close();
    site = open();
    await phase("finished", () => site.work.recover(() => {}));
    expect(savedBinding(site.store, threadId)).toMatchObject({
      family: family.family,
      nativeSessionId,
      epoch: 2,
    });
    expect(log).toEqual(["open", "fixture input", nativeSessionId, "read original root"]);
  } finally {
    steer?.input.resolve(v.parse(MessageIdSchema, crypto.randomUUID()));
    steer?.release.resolve();
    steer?.replay.resolve();
    await site.close();
    host.close();
    lock.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test(
  "a registered family dispatches a thread and recovers its original root after reopening the store",
  () => exerciseFamily(),
  15000,
);

test(
  "the registered Codex family dispatch path persists a verified steer read once",
  () => exerciseFamily(steerProbe()),
  15000,
);
