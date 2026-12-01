import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  HandoffContextSchema,
  HostInstanceIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
  PrincipalIdSchema,
  RequestResultSchema,
  SessionBindingSchema,
  TextReturnedEventSchema,
  ThreadIdSchema,
  ThreadSchema,
  WRITING_MODEL_SETTINGS,
  WRITING_TASKS,
  type CommandReceipt,
  type ProjectId,
  type Thread,
  type WritingModelSelection,
  type WritingRefusal,
  type WritingResult,
  type WritingTarget,
  type WritingTask,
} from "@kraka/protocol";
import type { AdapterCallResult } from "./adapter-contract";
import type { InstanceServiceResult } from "./adapter-services";
import type { LocalActor } from "../store/command-receipts";
import type { FrozenDelivery } from "./executor-records";
import { renameThread } from "../thread/thread-commands";
import { registerProject } from "../project/project-register-command";
import { readThread, type EnvironmentStore } from "../store/store";
import { openStore } from "../store-features/composition";
import { SessionBindings } from "../session/session-binding";
import { HandoffDeliveries } from "../session/session-delivery";
import { settingCommand } from "../settings/setting-store";
import { deleteThread } from "../thread/thread-delete";
import { openWriter } from "../store/writer";
import {
  WritingOperations,
  admitsWritingPermit,
  checkWritingInstance,
  readWritingDraft,
  readWritingOperation,
  readWritingReply,
  writingPermit,
  type TextCommand,
  type WritingHost,
  type WritingInstance,
} from "./writing";

const TIMEOUT = 30000;
const command = (id: string) => v.parse(CommandIdSchema, id);
const version = (n: number | string) => v.parse(ObjectVersionSchema, String(n));
const instanceId = (id: string) => v.parse(ExecutorInstanceIdSchema, id);
type Reply = AdapterCallResult<InstanceServiceResult<TextCommand>>;
const text = (value: string): Reply => ({
  kind: "ok",
  value: { kind: "service", result: { text: value } },
});
const ready = { state: "yes", verifiedAt: 1 } as const;
const catalog = (...ids: string[]) => ({
  checkedAt: 1,
  models: ids.map((id, index) => ({
    id,
    displayName: id,
    slug: id,
    isDefault: index === 0,
    options: {
      effort: { kind: "enum" as const, values: ["low", "high"] },
      stream: { kind: "boolean" as const },
    },
  })),
});

/** Records what actually reaches each instance and holds a reply until the test releases it. */
function peer() {
  const calls: {
    instance: string;
    task: WritingTask;
    model: string;
    options: unknown;
    prompt: string;
    capabilityVersion: number;
  }[] = [];
  const views = new Map<string, Omit<WritingInstance, "generate">>();
  let reply: (call: (typeof calls)[number]) => Reply | Promise<Reply> = (call) =>
    text(`${call.task} by ${call.model}`);
  let lookup: (() => Promise<void>) | undefined;
  const host: WritingHost = {
    async instance(_actor, _project, id) {
      await lookup?.();
      const view = views.get(id);
      return view
        ? {
            ...view,
            async generate(permit, cmd) {
              const call = {
                instance: permit.instanceId,
                task: cmd.request.task,
                model: cmd.request.model.id,
                options: cmd.request.model.options,
                prompt: cmd.request.prompt,
                capabilityVersion: permit.capabilityVersion,
              };
              calls.push(call);
              return reply(call);
            },
          }
        : null;
    },
  };
  return {
    calls,
    host,
    views,
    add(id: string, models: string[], change: Partial<WritingInstance> = {}) {
      views.set(id, {
        family: "codex",
        instanceId: instanceId(id),
        enabled: true,
        configurationVersion: version(1),
        capabilityVersion: 7,
        readiness: {
          configured: ready,
          installed: ready,
          authenticated: ready,
          model: ready,
          operation: ready,
        },
        textGeneration: { kind: "native" },
        models: catalog(...models),
        current: () => true,
        ...change,
      });
    },
    reply(next: typeof reply) {
      reply = next;
    },
    lookup(next: typeof lookup) {
      lookup = next;
    },
  };
}

async function fixture(
  run: (f: {
    store: EnvironmentStore;
    actor: LocalActor;
    projectId: ProjectId;
    thread: Thread;
    select(task: WritingTask, selection: WritingModelSelection | null, layer?: "environment"): void;
    /** Runs after this writer has closed, against a writer newly opened on the same state. */
    restart(use: (store: EnvironmentStore) => Promise<void>): void;
  }) => Promise<void>,
) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-s66-")));
  try {
    const state = join(root, "state"),
      directory = join(root, "project");
    mkdirSync(state);
    mkdirSync(directory);
    const open = async <T>(use: (store: EnvironmentStore) => Promise<T>) => {
      const lease = await openWriter(
        state,
        v.parse(HostInstanceIdSchema, crypto.randomUUID()),
        performance.now() + 5000,
      );
      if (lease.kind !== "writer") throw Error("Missing fixture writer");
      try {
        const store = openStore(lease.lease);
        try {
          return await use(store);
        } finally {
          store.db.close(true);
        }
      } finally {
        lease.close();
      }
    };
    let restarted: ((store: EnvironmentStore) => Promise<void>) | undefined;
    await open(async (store) => {
      const actor: LocalActor = {
        id: v.parse(PrincipalIdSchema, "owner"),
        environmentId: store.writer.environmentId,
        allows: () => true,
      };
      const registered = registerProject({
        transaction: store,
        actor,
        commandId: command("register"),
        environmentId: actor.environmentId,
        realPath: directory,
      });
      if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
        throw Error("Missing fixture project");
      const projectId = registered.result.project.id;
      const thread = v.parse(ThreadSchema, {
        id: "thread",
        projectId,
        worktreeId: null,
        title: "Untitled",
        lineage: { kind: "root" },
        version: "1",
      });
      store.db.run("INSERT INTO threads VALUES(?,?)", [thread.id, JSON.stringify(thread)]);
      let writes = 0;
      await run({
        store,
        actor,
        projectId,
        thread,
        restart(use) {
          restarted = use;
        },
        select(task, selection, layer) {
          const field = WRITING_MODEL_SETTINGS[task];
          const target = layer
            ? { kind: layer, environmentId: actor.environmentId }
            : { kind: "project", environmentId: actor.environmentId, projectId };
          const read = settingCommand(
            { actor, transaction: store, commandId: command(`read-${++writes}`) },
            "settings.read",
            { field, target, checkout: null },
          );
          if (read.kind !== "accepted" || read.result.kind !== "settingRead")
            throw Error("Missing fixture setting");
          const saved = settingCommand(
            { actor, transaction: store, commandId: command(`write-${writes}`) },
            "settings.write",
            {
              field,
              target,
              checkout: null,
              baseVersion: read.result.readback.fieldVersion,
              change: { kind: "set", value: selection },
            },
          );
          expect(saved).toMatchObject({ kind: "accepted", result: { kind: "settingSaved" } });
        },
      });
    });
    if (restarted) await open(restarted);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}
function written(receipt: CommandReceipt): WritingResult {
  if (receipt.kind !== "accepted" || receipt.result.kind !== "writingGenerated")
    throw Error(`Expected a writing result: ${JSON.stringify(receipt)}`);
  return receipt.result;
}
const selection = (instance: string, modelId: string, options = {}) => ({
  instanceId: instanceId(instance),
  modelId,
  options,
});

test(
  "each purpose reaches the instance and model its own setting selects",
  async () => {
    await fixture(async ({ store, actor, projectId, thread, select }) => {
      const p = peer();
      p.add("local", ["small", "large"]);
      p.add("remote", ["prose", "speech"]);
      const routes = {
        threadTitle: selection("local", "small", { effort: "low" }),
        commitMessage: selection("local", "large", { stream: true, effort: "high" }),
        pullRequestText: selection("remote", "prose"),
        transcriptCleanup: selection("remote", "speech"),
      } satisfies Record<WritingTask, WritingModelSelection>;
      // The environment default is used by the one purpose with no project override.
      select("transcriptCleanup", routes.transcriptCleanup, "environment");
      for (const task of WRITING_TASKS)
        if (task !== "transcriptCleanup") select(task, routes[task]);
      const service = new WritingOperations(store, p.host);
      const project: WritingTarget = { kind: "project", projectId };
      const inThread: WritingTarget = { kind: "thread", projectId, threadId: thread.id };
      for (const task of WRITING_TASKS) {
        const target = task === "threadTitle" || task === "commitMessage" ? inThread : project;
        const result = written(
          await service.generateForTask({
            actor,
            target,
            purpose: task,
            text: `source of ${task}`,
            sourceVersion: version(3),
            destinationVersion: task === "threadTitle" ? thread.version : version(0),
            commandId: command(task),
          }),
        );
        expect(result).toEqual({
          kind: "writingGenerated",
          requestId: command(task),
          task,
          target,
          model: routes[task],
          sourceVersion: version(3),
          outcome: {
            kind: "completed",
            text: `${task} by ${routes[task].modelId}`,
            status: "applied",
            destinationVersion: version(task === "threadTitle" ? 2 : 1),
          },
        });
        if (task !== "threadTitle")
          expect(readWritingDraft(store, target, task)).toEqual({
            text: `${task} by ${routes[task].modelId}`,
            version: version(1),
            sourceVersion: version(3),
            requestId: command(task),
          });
      }
      expect(p.calls.map(({ prompt, ...call }) => call)).toEqual(
        WRITING_TASKS.map((task) => ({
          instance: routes[task].instanceId,
          task,
          model: routes[task].modelId,
          options: routes[task].options,
          capabilityVersion: 7,
        })),
      );
      for (const [index, task] of WRITING_TASKS.entries())
        expect(p.calls[index]?.prompt.endsWith(`\n\nsource of ${task}`)).toBe(true);
      expect(readThread(store.db, thread.id)).toMatchObject({
        title: "threadTitle by small",
        version: "2",
      });
      // A thread title needs its thread, and a purpose with no selection is never given another model.
      expect(
        await service.generateForTask({
          actor,
          target: project,
          purpose: "threadTitle",
          text: "source",
          sourceVersion: version(1),
          destinationVersion: version(0),
          commandId: command("title-without-thread"),
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      select("pullRequestText", null);
      expect(
        await service.generateForTask({
          actor,
          target: project,
          purpose: "pullRequestText",
          text: "source",
          sourceVersion: version(4),
          destinationVersion: version(1),
          commandId: command("no-selection"),
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      expect(p.calls).toHaveLength(4);
    });
  },
  TIMEOUT,
);

test(
  "an outdated permit cannot select a different instance",
  async () => {
    const p = peer();
    p.add("first", ["small"]);
    p.add("second", ["small"]);
    const [first, second] = await Promise.all([
      p.host.instance({} as LocalActor, "p" as ProjectId, instanceId("first")),
      p.host.instance({} as LocalActor, "p" as ProjectId, instanceId("second")),
    ]);
    if (!first || !second) throw Error("Missing fixture instances");
    const permit = writingPermit(first);
    if (!permit) throw Error("Missing fixture permit");
    const frozen = {
      model: selection("first", "small"),
      family: first.family,
      capabilityVersion: first.capabilityVersion,
      configurationVersion: first.configurationVersion,
    };
    expect(admitsWritingPermit(frozen, first, permit)).toBe(true);
    // The same permit against another instance, or the same instance after it changed.
    expect(admitsWritingPermit(frozen, second, permit)).toBe(false);
    expect(
      admitsWritingPermit({ ...frozen, model: selection("second", "small") }, second, permit),
    ).toBe(false);
    expect(admitsWritingPermit(frozen, { ...first, capabilityVersion: 8 }, permit)).toBe(false);
    expect(
      admitsWritingPermit(frozen, { ...first, configurationVersion: version(2) }, permit),
    ).toBe(false);
    expect(admitsWritingPermit(frozen, { ...first, family: "pi" }, permit)).toBe(false);
    expect(admitsWritingPermit(frozen, { ...first, current: () => false }, permit)).toBe(false);
    expect(writingPermit({ ...first, textGeneration: undefined })).toBeNull();
    expect(
      writingPermit({ ...first, textGeneration: { kind: "unsupported", reason: "no" } }),
    ).toBeNull();

    await fixture(async ({ store, actor, projectId, select }) => {
      select("commitMessage", selection("first", "small"));
      const service = new WritingOperations(store, p.host);
      const request = (id: string) =>
        service.generateForTask({
          actor,
          target: { kind: "project", projectId },
          purpose: "commitMessage",
          text: "diff",
          sourceVersion: version(1),
          destinationVersion: version(0),
          commandId: command(id),
        });
      // The setting moves to the second instance while the first is being looked up.
      const held = Promise.withResolvers<void>();
      p.lookup(() => held.promise);
      const moving = request("moved-setting");
      select("commitMessage", selection("second", "small"));
      p.lookup(undefined);
      held.resolve();
      expect(written(await moving)).toMatchObject({
        model: { instanceId: "first" },
        outcome: { kind: "completed", status: "applied" },
      });
      expect(p.calls.map((call) => call.instance)).toEqual(["first"]);
      // The instance behind the selection is replaced between the lookup and the invocation.
      p.add("second", ["small"], { current: () => false });
      expect(written(await request("replaced-instance"))).toMatchObject({
        model: { instanceId: "second", modelId: "small" },
        outcome: { kind: "refused", refusal: { class: "staleCapability" } },
      });
      // The host answers with a different instance than the one the setting names.
      p.views.set("second", { ...first });
      expect(written(await request("foreign-instance")).outcome).toEqual({
        kind: "refused",
        refusal: { class: "instanceUnavailable", executorError: null },
      });
      expect(p.calls).toHaveLength(1);
    });
  },
  TIMEOUT,
);

test(
  "the recheck before invocation names why a selected model cannot be used",
  async () => {
    const p = peer();
    p.add("writer", ["small"]);
    const view = await p.host.instance({} as LocalActor, "p" as ProjectId, instanceId("writer"));
    if (!view) throw Error("Missing fixture instance");
    const no = { state: "no", verifiedAt: 1 } as const;
    const chosen = selection("writer", "small", { effort: "low", stream: true });
    const cases: [
      Partial<WritingInstance>,
      WritingModelSelection,
      WritingRefusal["class"] | "ok",
      string | null,
    ][] = [
      [{}, chosen, "ok", null],
      [{ enabled: false }, chosen, "instanceUnavailable", null],
      [{ readiness: { ...view.readiness, installed: no } }, chosen, "notInstalled", null],
      [{ readiness: { ...view.readiness, authenticated: no } }, chosen, "notAuthenticated", null],
      [
        { readiness: { ...view.readiness, authenticated: { state: "unknown", verifiedAt: null } } },
        chosen,
        "notAuthenticated",
        null,
      ],
      [{ textGeneration: undefined }, chosen, "textGenerationUnsupported", null],
      [
        { textGeneration: { kind: "unsupported", reason: "No text service" } },
        chosen,
        "textGenerationUnsupported",
        "No text service",
      ],
      [{ models: null }, chosen, "modelNotListed", null],
      [{}, selection("writer", "absent"), "modelNotListed", null],
      [
        {
          models: {
            checkedAt: 1,
            models: catalog("small").models.map((m) => ({
              ...m,
              unavailableReason: "Plan excludes it",
            })),
          },
        },
        chosen,
        "modelUnavailable",
        "Plan excludes it",
      ],
      [{}, selection("writer", "small", { effort: "medium" }), "unsupportedOptions", "effort"],
      [{}, selection("writer", "small", { stream: "true" }), "unsupportedOptions", "stream"],
      [{}, selection("writer", "small", { temperature: 1 }), "unsupportedOptions", "temperature"],
    ];
    for (const [change, model, expected, error] of cases)
      expect(checkWritingInstance({ ...view, ...change }, model)).toEqual(
        expected === "ok" ? null : { class: expected, executorError: error },
      );
    expect(checkWritingInstance(null, chosen)).toEqual({
      class: "instanceUnavailable",
      executorError: null,
    });
  },
  TIMEOUT,
);

test(
  "blank output is a failure",
  async () => {
    await fixture(async ({ store, actor, projectId, thread, select }) => {
      const p = peer();
      p.add("writer", ["small", "denied"]);
      select("threadTitle", selection("writer", "small"));
      select("commitMessage", selection("writer", "denied", { effort: "high" }));
      const service = new WritingOperations(store, p.host);
      const target: WritingTarget = { kind: "thread", projectId, threadId: thread.id };
      for (const [index, blank] of ["", " \n\t"].entries()) {
        p.reply(() => text(blank));
        expect(
          written(
            await service.generateForTask({
              actor,
              target,
              purpose: "threadTitle",
              text: "conversation",
              sourceVersion: version(1),
              destinationVersion: thread.version,
              commandId: command(`blank-${index}`),
            }),
          ).outcome,
        ).toEqual({ kind: "refused", refusal: { class: "blankOutput", executorError: null } });
      }
      expect(readThread(store.db, thread.id)).toEqual(thread);
      // The account refuses a model its catalog still lists. The selection is reported as chosen.
      p.reply((call) => ({
        kind: "rejected",
        reason: "operationRejected",
        message: `Model ${call.model} is not available to this account`,
      }));
      const denied = written(
        await service.generateForTask({
          actor,
          target,
          purpose: "commitMessage",
          text: "diff",
          sourceVersion: version(1),
          destinationVersion: version(0),
          commandId: command("denied"),
        }),
      );
      expect(denied).toMatchObject({
        model: { instanceId: "writer", modelId: "denied", options: { effort: "high" } },
        outcome: {
          kind: "refused",
          refusal: {
            class: "operationRejected",
            executorError: "Model denied is not available to this account",
          },
        },
      });
      expect(readWritingDraft(store, target, "commitMessage")).toBeNull();
      // Leading and trailing whitespace around real text is the model's text and is kept.
      p.reply(() => text("  Kept as returned\n"));
      expect(
        written(
          await service.generateForTask({
            actor,
            target,
            purpose: "threadTitle",
            text: "conversation",
            sourceVersion: version(1),
            destinationVersion: thread.version,
            commandId: command("kept"),
          }),
        ).outcome,
      ).toMatchObject({ kind: "completed", text: "  Kept as returned\n", status: "applied" });
      expect(readThread(store.db, thread.id)?.title).toBe("  Kept as returned\n");
    });
  },
  TIMEOUT,
);

test(
  "a retry reuses the recorded draft",
  async () => {
    await fixture(async ({ store, actor, projectId, select }) => {
      const p = peer();
      p.add("writer", ["small"]);
      select("commitMessage", selection("writer", "small"));
      select("pullRequestText", selection("writer", "small"));
      const service = new WritingOperations(store, p.host);
      const target: WritingTarget = { kind: "project", projectId };
      const request = (
        id: string,
        change: Partial<Parameters<typeof service.generateForTask>[0]> = {},
      ) =>
        service.generateForTask({
          actor,
          target,
          purpose: "commitMessage",
          text: "diff",
          sourceVersion: version(1),
          destinationVersion: version(0),
          commandId: command(id),
          ...change,
        });
      // Two sends of one command share one upstream request while it is pending.
      const gate = Promise.withResolvers<void>();
      p.reply(async (call) => {
        await gate.promise;
        return text(`draft ${p.calls.length} by ${call.model}`);
      });
      const first = request("K"),
        joined = request("K");
      expect(await request("K", { text: "another diff" })).toMatchObject({
        kind: "rejected",
        failure: { kind: "idConflict" },
      });
      gate.resolve();
      const receipt = await first;
      expect(await joined).toEqual(receipt);
      expect(written(receipt).outcome).toEqual({
        kind: "completed",
        text: "draft 1 by small",
        status: "applied",
        destinationVersion: version(1),
      });
      // After completion the stored outcome answers, whatever the draft has become since.
      expect(
        written(
          await request("next", { sourceVersion: version(2), destinationVersion: version(1) }),
        ).outcome,
      ).toMatchObject({
        text: "draft 2 by small",
        destinationVersion: "2",
      });
      expect(await request("K")).toEqual(receipt);
      expect(await request("K", { destinationVersion: version(1) })).toMatchObject({
        kind: "rejected",
        failure: { kind: "idConflict" },
      });
      expect(p.calls).toHaveLength(2);
      // A lost reply leaves the delivery unknown. The same command never sends a second request.
      p.reply(() => {
        throw Error("connection reset after write");
      });
      const lost = await request("lost", { purpose: "pullRequestText" });
      expect(written(lost).outcome).toEqual({ kind: "unknown" });
      p.reply(() => ({ kind: "rejected", reason: "unsafeToRetry", message: null }));
      expect(
        written(await request("unsafe", { purpose: "pullRequestText", sourceVersion: version(2) }))
          .outcome,
      ).toEqual({ kind: "unknown" });
      p.reply(() => text("never used"));
      expect(await request("lost", { purpose: "pullRequestText" })).toEqual(lost);
      expect(p.calls).toHaveLength(4);
      expect(readWritingDraft(store, target, "pullRequestText")).toBeNull();
      // An explicit new command is a new request.
      expect(
        written(
          await request("again", {
            purpose: "pullRequestText",
            sourceVersion: version(2),
          }),
        ).outcome,
      ).toMatchObject({ kind: "completed", text: "never used", status: "applied" });
      expect(p.calls).toHaveLength(5);
    });
  },
  TIMEOUT,
);

test(
  "a request left with the model when the writer stops is recorded as unknown and not sent again",
  async () => {
    const p = peer();
    p.add("writer", ["small"]);
    let actor: LocalActor | undefined, target: WritingTarget | undefined;
    const request = (store: EnvironmentStore) => {
      if (!actor || !target) throw Error("Missing fixture");
      return new WritingOperations(store, p.host).generateForTask({
        actor,
        target,
        purpose: "commitMessage",
        text: "diff",
        sourceVersion: version(1),
        destinationVersion: version(0),
        commandId: command("interrupted"),
      });
    };
    await fixture(async (f) => {
      actor = f.actor;
      target = { kind: "project", projectId: f.projectId };
      f.select("commitMessage", selection("writer", "small"));
      const sent = Promise.withResolvers<void>();
      p.reply(() => {
        sent.resolve();
        return new Promise<Reply>(() => {});
      });
      void request(f.store);
      await sent.promise;
      expect(readWritingOperation(f.store, f.actor.id, "interrupted")?.state).toEqual({
        kind: "dispatched",
      });
      f.restart(async (store) => {
        expect(readWritingOperation(store, f.actor.id, "interrupted")?.state).toEqual({
          kind: "settled",
          outcome: { kind: "unknown" },
        });
        p.reply(() => text("a second paid request"));
        const receipt = await request(store);
        expect(written(receipt)).toMatchObject({
          model: { instanceId: "writer", modelId: "small" },
          outcome: { kind: "unknown" },
        });
        expect(await request(store)).toEqual(receipt);
        expect(
          readWritingDraft(store, { kind: "project", projectId: f.projectId }, "commitMessage"),
        ).toBeNull();
      });
    });
    expect(p.calls).toHaveLength(1);
  },
  TIMEOUT,
);

test(
  "a text return delivered while generation is pending leaves the writing operation and the conversation as they were",
  async () => {
    await fixture(async ({ store, actor, projectId, thread, select }) => {
      const p = peer();
      p.add("writer", ["small"]);
      select("threadTitle", selection("writer", "small"));
      select("commitMessage", selection("writer", "small"));
      const service = new WritingOperations(store, p.host);
      const target: WritingTarget = { kind: "thread", projectId, threadId: thread.id };
      // The conversation already has a session and a frozen delivery for its next input.
      const bindings = new SessionBindings(store, "fixture");
      const binding = v.parse(SessionBindingSchema, {
        family: "codex",
        instanceId: "writer",
        nativeSessionId: "native-session",
        epoch: 1,
        threadId: thread.id,
        attemptId: "attempt",
      });
      expect(await bindings.replace(null, binding)).toBe(true);
      const transfer = {
        transferId: "transfer",
        source: { environmentId: actor.environmentId, threadId: "source-thread", roundId: "round" },
        history: { coverage: "complete", missingSources: [], omittedItems: 0 },
      };
      const input = {
        messageId: "message",
        roundId: "target-round",
        attemptId: "attempt",
        deliveryId: "delivery",
      };
      const deliveries = new HandoffDeliveries(store);
      const frozen: FrozenDelivery = {
        attemptId: binding.attemptId,
        deliveryId: v.parse(DeliveryIdSchema, input.deliveryId),
        target: binding,
        messageVersion: version(1),
        input: {
          id: v.parse(MessageIdSchema, input.messageId),
          text: "The same text",
          references: [],
          attachments: [],
        },
        parts: [],
        handoff: v.parse(HandoffContextSchema, { ...transfer, messageIds: [] }),
        handoffEntries: [],
      };
      expect(await deliveries.record(frozen)).toBe("stored");

      const gates = {
        title: Promise.withResolvers<Reply>(),
        draft: Promise.withResolvers<Reply>(),
      };
      const sent = { title: Promise.withResolvers<void>(), draft: Promise.withResolvers<void>() };
      p.reply((call) => {
        const key = call.task === "threadTitle" ? "title" : "draft";
        sent[key].resolve();
        return gates[key].promise;
      });
      const pending = (purpose: WritingTask, id: string) => {
        let settled = false;
        const work = service
          .generateForTask({
            actor,
            target,
            purpose,
            text: "The same text",
            sourceVersion: version(1),
            destinationVersion: purpose === "threadTitle" ? thread.version : version(0),
            commandId: command(id),
          })
          .finally(() => {
            settled = true;
          });
        return { work, settled: () => settled };
      };
      const title = pending("threadTitle", "title"),
        draft = pending("commitMessage", "draft");
      await Promise.all([sent.title.promise, sent.draft.promise]);

      // A text return for this thread arrives with the same text and project.
      const returned = v.parse(TextReturnedEventSchema, {
        kind: "handoff.textReturned",
        version: "1",
        result: {
          kind: "textReturned",
          ...transfer,
          target: { environmentId: actor.environmentId, threadId: thread.id },
          text: "The same text",
          input,
        },
      });
      store.db.transaction(() => store.sync.record([], { returns: [returned] }))();
      // Neither the return nor a handoff command is an instance text result.
      expect(readWritingReply(returned.result)).toBeNull();
      expect(readWritingReply(v.parse(RequestResultSchema, returned.result))).toBeNull();
      expect(
        readWritingReply({
          kind: "service",
          result: { ...returned.result, text: "The same text" },
        }),
      ).toBeNull();
      expect(readWritingReply({ kind: "handoff", ...frozen.handoff })).toBeNull();
      expect(readWritingReply({ kind: "service", result: { text: "The same text" } })).toEqual({
        text: "The same text",
      });
      await Promise.resolve();
      for (const id of ["title", "draft"]) {
        expect(readWritingOperation(store, actor.id, id)?.state).toEqual({ kind: "dispatched" });
        expect(
          store.db.query("SELECT 1 FROM receipts WHERE actor=? AND command=?").get(actor.id, id),
        ).toBeNull();
      }
      expect(title.settled() || draft.settled()).toBe(false);
      expect(readThread(store.db, thread.id)).toEqual(thread);

      // Each operation completes on its own instance result.
      gates.draft.resolve(text("Describe the change"));
      expect(written(await draft.work).outcome).toMatchObject({
        kind: "completed",
        text: "Describe the change",
        status: "applied",
      });
      expect(title.settled()).toBe(false);
      gates.title.resolve(text("A generated title"));
      expect(written(await title.work).outcome).toMatchObject({
        kind: "completed",
        text: "A generated title",
        status: "applied",
        destinationVersion: "2",
      });

      // The separate return is still the record that was delivered.
      const reopened = v.parse(
        TextReturnedEventSchema,
        JSON.parse(
          store.db
            .query<{ data: string }, [string, string]>(
              "SELECT data FROM sync_returns WHERE source=? AND id=?",
            )
            .get(thread.id, transfer.transferId)?.data ?? "null",
        ),
      );
      expect(reopened.result.transferId).toBe(returned.result.transferId);
      expect(reopened.result.input).toEqual(returned.result.input);
      expect(reopened).toEqual(returned);
      expect(await bindings.current(thread.id)).toEqual(binding);
      expect(await bindings.history(thread.id)).toEqual([binding]);
      expect<unknown>(await deliveries.read(frozen.deliveryId)).toEqual(frozen);
      expect(p.calls.map((call) => call.task).sort()).toEqual(["commitMessage", "threadTitle"]);
    });
  },
  TIMEOUT,
);

test(
  "a result that arrives after the source or destination moved is returned as stale and overwrites nothing",
  async () => {
    await fixture(async ({ store, actor, projectId, thread, select }) => {
      const p = peer();
      p.add("writer", ["small"]);
      select("threadTitle", selection("writer", "small"));
      select("commitMessage", selection("writer", "small"));
      const service = new WritingOperations(store, p.host);
      const target: WritingTarget = { kind: "thread", projectId, threadId: thread.id };
      const gated = () => {
        const gate = Promise.withResolvers<Reply>(),
          sent = Promise.withResolvers<void>();
        p.reply(() => {
          sent.resolve();
          return gate.promise;
        });
        return { gate, sent: sent.promise };
      };
      // The human renames the thread while the title is being written.
      const late = gated();
      const title = service.generateForTask({
        actor,
        target,
        purpose: "threadTitle",
        text: "conversation",
        sourceVersion: version(1),
        destinationVersion: thread.version,
        commandId: command("late-title"),
      });
      await late.sent;
      expect(
        renameThread({
          actor,
          commandId: command("rename"),
          transaction: store,
          threadId: thread.id,
          title: "Named by a person",
        }),
      ).toMatchObject({ kind: "accepted", result: { kind: "threadRenamed", version: "2" } });
      late.gate.resolve(text("Named by a model"));
      const stale = await title;
      expect(written(stale).outcome).toEqual({
        kind: "completed",
        text: "Named by a model",
        status: "stale",
        changed: ["destination"],
        destinationVersion: version(2),
      });
      expect(readThread(store.db, thread.id)).toMatchObject({
        title: "Named by a person",
        version: "2",
      });
      // Two revisions of one source race. The older result does not replace the newer draft.
      const draft = (id: string, source: number, destination: number) =>
        service.generateForTask({
          actor,
          target,
          purpose: "commitMessage",
          text: `diff ${source}`,
          sourceVersion: version(source),
          destinationVersion: version(destination),
          commandId: command(id),
        });
      const older = gated();
      const first = draft("older", 1, 0);
      await older.sent;
      p.reply(() => text("Message for revision 2"));
      expect(written(await draft("newer", 2, 0)).outcome).toMatchObject({
        status: "applied",
        destinationVersion: "1",
      });
      older.gate.resolve(text("Message for revision 1"));
      expect(written(await first).outcome).toEqual({
        kind: "completed",
        text: "Message for revision 1",
        status: "stale",
        changed: ["source", "destination"],
        destinationVersion: version(1),
      });
      expect(readWritingDraft(store, target, "commitMessage")).toMatchObject({
        text: "Message for revision 2",
        version: "1",
        sourceVersion: "2",
        requestId: "newer",
      });
      // The stale result is what a repeat of its command reads.
      expect(
        await service.generateForTask({
          actor,
          target,
          purpose: "threadTitle",
          text: "conversation",
          sourceVersion: version(1),
          destinationVersion: thread.version,
          commandId: command("late-title"),
        }),
      ).toEqual(stale);
      expect(p.calls).toHaveLength(3);
      // The thread is deleted while a draft is being written, and no later request can name it.
      const last = gated();
      const pending = draft("deleted-meanwhile", 3, 1);
      await last.sent;
      expect(
        deleteThread(
          { actor, commandId: command("delete"), transaction: store },
          { threadId: thread.id, baseVersion: version(2) },
        ).receipt,
      ).toMatchObject({ kind: "accepted", result: { kind: "threadDeleted" } });
      last.gate.resolve(text("Message for a deleted thread"));
      expect(written(await pending).outcome).toEqual({
        kind: "refused",
        refusal: { class: "invalidState", executorError: null },
      });
      expect(readWritingDraft(store, target, "commitMessage")).toMatchObject({
        requestId: "newer",
      });
      expect(await draft("after-delete", 4, 1)).toMatchObject({
        kind: "rejected",
        failure: { kind: "notFound" },
      });
      expect(p.calls).toHaveLength(4);
    });
  },
  TIMEOUT,
);
