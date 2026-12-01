import * as v from "valibot";
import {
  AdapterFamilySchema,
  canonicalJson,
  CommandIdSchema,
  CommandReceiptSchema,
  DeliveryIdSchema,
  ObjectVersionSchema,
  PrincipalIdSchema,
  REQUEST_METHODS,
  ThreadSchema,
  WRITING_MODEL_SETTINGS,
  WritingGenerateSchema,
  WritingModelSelectionSchema,
  WritingOutcomeSchema,
  type AdapterFamily,
  type AuthorizationTarget,
  type CapabilitySupport,
  type CommandId,
  type CommandReceipt,
  type ExecutorInstanceId,
  type ObjectVersion,
  type ProjectId,
  type WritingGenerate,
  type WritingModelSelection,
  type WritingOutcome,
  type WritingRefusal,
  type WritingResult,
  type WritingTarget,
  type WritingTask,
} from "@kraka/protocol";
import type { AdapterCallResult, ReadinessLayer } from "./adapter-contract";
import type { Readiness } from "./adapter-types";
import type { ActionPermit, SessionSetup } from "./adapter-types";
import type { InstanceServiceCommand, InstanceServiceResult } from "./adapter-services";
import { checkCommand, commandIntent, reject, type LocalActor } from "../store/command-receipts";
import type { ModelCatalog } from "./adapter-services";
import { type EnvironmentStore, readProject, readThread } from "../store/store";
import { settingsSnapshot } from "../settings/setting-store";
import { readSetting } from "../settings/settings";

export const writingTables = `
CREATE TABLE IF NOT EXISTS writing_operations(actor TEXT NOT NULL, command TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(actor,command));
CREATE TABLE IF NOT EXISTS writing_sources(target TEXT NOT NULL, task TEXT NOT NULL, version TEXT NOT NULL, PRIMARY KEY(target,task));
CREATE TABLE IF NOT EXISTS writing_drafts(target TEXT NOT NULL, task TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(target,task));
`;

export type TextCommand = Extract<InstanceServiceCommand, { capability: "generateText" }>;
export type TextPermit = ActionPermit<AdapterFamily, "generateText">;
/** One instance as the environment currently knows it. Each fact is read from the same registration and probe. */
export type WritingInstance = {
  family: AdapterFamily;
  instanceId: ExecutorInstanceId;
  enabled: boolean;
  configurationVersion: ObjectVersion;
  capabilityVersion: number;
  readiness: Readonly<Record<ReadinessLayer, Readiness>>;
  /** The dedicated declaration. The 46-row matrix says nothing about text generation. */
  textGeneration: CapabilitySupport | undefined;
  models: ModelCatalog | null;
  /** False once the registration, probe or project directory behind this view has been replaced. */
  current(): boolean;
  generate(
    permit: TextPermit,
    command: TextCommand,
  ): Promise<AdapterCallResult<InstanceServiceResult<TextCommand>>>;
};
export interface WritingHost {
  /** Null when the actor cannot use the instance for this project, or it cannot be probed there. */
  instance(
    actor: LocalActor,
    projectId: ProjectId,
    instanceId: ExecutorInstanceId,
  ): Promise<WritingInstance | null>;
}

const draftSchema = v.strictObject({
  text: v.string(),
  version: ObjectVersionSchema,
  sourceVersion: ObjectVersionSchema,
  requestId: CommandIdSchema,
});
export type WritingDraft = v.InferOutput<typeof draftSchema>;
/** Everything a dispatched request is held to. Later setting or instance changes do not move it. */
const operationSchema = v.strictObject({
  requestId: CommandIdSchema,
  actor: PrincipalIdSchema,
  intent: v.string(),
  request: WritingGenerateSchema,
  model: WritingModelSelectionSchema,
  setting: v.strictObject({
    field: v.string(),
    sourceVersion: v.nullable(ObjectVersionSchema),
    readVersion: ObjectVersionSchema,
  }),
  family: AdapterFamilySchema,
  configurationVersion: ObjectVersionSchema,
  capabilityVersion: v.number(),
  deliveryId: DeliveryIdSchema,
  state: v.variant("kind", [
    v.strictObject({ kind: v.literal("dispatched") }),
    v.strictObject({ kind: v.literal("settled"), outcome: WritingOutcomeSchema }),
  ]),
});
export type WritingOperation = v.InferOutput<typeof operationSchema>;

const instructions = {
  threadTitle:
    "Write a short title for the conversation below. Reply with the title only, on one line.",
  commitMessage:
    "Write a Git commit message for the change below. Reply with the message only: a summary line, then a body if one is needed.",
  pullRequestText:
    "Write a pull request title and description for the change below. Reply with the title on the first line, a blank line, then the description.",
  transcriptCleanup:
    "Clean up the dictated text below. Fix punctuation and obvious recognition errors and keep its meaning and wording. Reply with the cleaned text only.",
} as const satisfies Record<WritingTask, string>;
export function writingPrompt(task: WritingTask, text: string) {
  return `${instructions[task]}\n\n${text}`;
}

const refused = (kind: WritingRefusal["class"], executorError: string | null = null) =>
  ({ class: kind, executorError }) satisfies WritingRefusal;

/** Rechecked against the current instance immediately before each invocation. */
export function checkWritingInstance(
  instance: WritingInstance | null,
  selection: WritingModelSelection,
): WritingRefusal | null {
  if (!instance || instance.instanceId !== selection.instanceId || !instance.enabled)
    return refused("instanceUnavailable");
  if (!instance.current()) return refused("staleCapability");
  const ready = (layer: ReadinessLayer) => {
    const { state, verifiedAt } = instance.readiness[layer];
    return state === "yes" && verifiedAt !== null;
  };
  if (!ready("configured") || !ready("installed")) return refused("notInstalled");
  if (!ready("authenticated")) return refused("notAuthenticated");
  const declared = instance.textGeneration;
  if (!declared || declared.kind === "unsupported")
    return refused("textGenerationUnsupported", declared?.reason ?? null);
  const model = instance.models?.models.find((m) => m.id === selection.modelId);
  if (!model) return refused("modelNotListed");
  if (model.unavailableReason !== undefined)
    return refused("modelUnavailable", model.unavailableReason);
  for (const [name, value] of Object.entries(selection.options)) {
    const option = model.options[name];
    if (
      !option ||
      (option.kind === "enum"
        ? typeof value !== "string" || !option.values.includes(value)
        : typeof value !== option.kind)
    )
      return refused("unsupportedOptions", name);
  }
  return null;
}

/** A permit names one instance at one capability version. It is issued only for a usable declaration. */
export function writingPermit(instance: WritingInstance): TextPermit | null {
  const support = instance.textGeneration;
  return support && support.kind !== "unsupported"
    ? {
        instanceId: instance.instanceId,
        family: instance.family,
        capabilityVersion: instance.capabilityVersion,
        capability: "generateText",
        support,
        stillAllowed: () => instance.current(),
      }
    : null;
}

/** A permit issued for another instance, family or snapshot cannot carry this operation. */
export function admitsWritingPermit(
  operation: Pick<
    WritingOperation,
    "model" | "family" | "capabilityVersion" | "configurationVersion"
  >,
  instance: WritingInstance,
  permit: TextPermit,
) {
  return (
    permit.capability === "generateText" &&
    permit.instanceId === operation.model.instanceId &&
    permit.instanceId === instance.instanceId &&
    permit.family === operation.family &&
    permit.family === instance.family &&
    permit.capabilityVersion === operation.capabilityVersion &&
    permit.capabilityVersion === instance.capabilityVersion &&
    instance.configurationVersion === operation.configurationVersion &&
    instance.current() &&
    permit.stillAllowed?.() !== false
  );
}

const replySchema = v.strictObject({
  kind: v.literal("service"),
  result: v.strictObject({ text: v.string() }),
});
/**
 * Only the instance-level text result settles a writing operation. A session handoff command and a
 * `textReturned` result carry text too, but belong to a conversation's delivery and are not read here.
 */
export function readWritingReply(reply: unknown): { text: string } | null {
  const parsed = v.safeParse(replySchema, reply);
  return parsed.success ? parsed.output.result : null;
}

type Generated =
  | { kind: "generated"; text: string }
  | Extract<WritingOutcome, { kind: "refused" | "unknown" }>;
function interpret(reply: AdapterCallResult<unknown>): Generated {
  if (reply.kind === "rejected") {
    // The executor cannot say whether it ran the request, so it is not sent again.
    if (reply.reason === "unsafeToRetry") return { kind: "unknown" };
    const kind =
      reply.reason === "invalidCapabilitySnapshot"
        ? "staleCapability"
        : reply.reason === "unsupported" ||
            reply.reason === "notAuthenticated" ||
            reply.reason === "usageLimited" ||
            reply.reason === "requestExpired" ||
            reply.reason === "operationRejected"
          ? reply.reason
          : "invalidState";
    return { kind: "refused", refusal: refused(kind, reply.message) };
  }
  const result = readWritingReply(reply.value);
  if (!result) return { kind: "unknown" };
  // The text is kept exactly as returned. Only an all-blank reply is a failure.
  return result.text.trim() === ""
    ? { kind: "refused", refusal: refused("blankOutput") }
    : { kind: "generated", text: result.text };
}

const authorizationTarget = (target: WritingTarget): AuthorizationTarget =>
  target.kind === "thread"
    ? { kind: "thread", threadId: target.threadId }
    : { kind: "project", projectId: target.projectId };
const next = (version: ObjectVersion) => v.parse(ObjectVersionSchema, String(BigInt(version) + 1n));
const zero = v.parse(ObjectVersionSchema, "0");

export function readWritingDraft(
  store: EnvironmentStore,
  target: WritingTarget,
  task: WritingTask,
) {
  const row = store.db
    .query<{ data: string }, [string, string]>(
      "SELECT data FROM writing_drafts WHERE target=? AND task=?",
    )
    .get(canonicalJson(target), task);
  return row ? v.parse(draftSchema, JSON.parse(row.data)) : null;
}
export function readWritingOperation(store: EnvironmentStore, actor: string, command: string) {
  const row = store.db
    .query<{ data: string }, [string, string]>(
      "SELECT data FROM writing_operations WHERE actor=? AND command=?",
    )
    .get(actor, command);
  return row ? v.parse(operationSchema, JSON.parse(row.data)) : null;
}
type Accepted = Pick<WritingOperation, "requestId" | "actor" | "intent" | "request" | "model">;
function result(accepted: Accepted, outcome: WritingOutcome): WritingResult {
  return {
    kind: "writingGenerated",
    requestId: accepted.requestId,
    task: accepted.request.task,
    target: accepted.request.target,
    model: accepted.model,
    sourceVersion: accepted.request.source.version,
    outcome,
  };
}
/** The stored outcome a repeat of the command reads. */
function record(store: EnvironmentStore, accepted: Accepted, outcome: WritingOutcome) {
  const receipt = v.parse(CommandReceiptSchema, {
    kind: "accepted",
    commandId: accepted.requestId,
    result: result(accepted, outcome),
  });
  store.db.run("INSERT INTO receipts(actor,command,intent,data) VALUES(?,?,?,?)", [
    accepted.actor,
    accepted.requestId,
    accepted.intent,
    JSON.stringify(receipt),
  ]);
  store.beforeCommit?.(REQUEST_METHODS.generateWriting.method);
  return receipt;
}
/** A dispatched operation and its receipt change together. */
function settle(store: EnvironmentStore, operation: WritingOperation, outcome: WritingOutcome) {
  const settled: WritingOperation = { ...operation, state: { kind: "settled", outcome } };
  store.db.run("UPDATE writing_operations SET data=? WHERE actor=? AND command=?", [
    JSON.stringify(settled),
    operation.actor,
    operation.requestId,
  ]);
  return record(store, operation, outcome);
}
/**
 * A request that was dispatched when the writer stopped may have reached the model. Its outcome is
 * recorded as unknown and it is never sent again. The user asks again under a new command ID.
 */
export function recoverWritingOperations(store: EnvironmentStore) {
  for (const row of store.db
    .query<{ data: string }, []>(
      "SELECT data FROM writing_operations WHERE json_extract(data,'$.state.kind')='dispatched'",
    )
    .all())
    settle(store, v.parse(operationSchema, JSON.parse(row.data)), { kind: "unknown" });
}

export type WritingRequest = {
  actor: LocalActor;
  target: WritingTarget;
  purpose: WritingTask;
  text: string;
  sourceVersion: ObjectVersion;
  destinationVersion: ObjectVersion;
  commandId: CommandId;
};
export class WritingOperations {
  private readonly pending = new Map<string, { intent: string; work: Promise<CommandReceipt> }>();
  constructor(
    private readonly store: EnvironmentStore,
    private readonly host: WritingHost,
  ) {}

  /** Resolves the purpose's setting once, then sends one request to exactly that instance and model. */
  generateForTask(input: WritingRequest): Promise<CommandReceipt> {
    const { actor, commandId } = input;
    const request = v.parse(WritingGenerateSchema, {
      target: input.target,
      task: input.purpose,
      source: { text: input.text, version: input.sourceVersion },
      destinationVersion: input.destinationVersion,
    });
    const scope = authorizationTarget(request.target);
    const context = { actor, commandId, transaction: this.store };
    const checked = checkCommand(context, REQUEST_METHODS.generateWriting, request, scope);
    if (checked.receipt) return Promise.resolve(checked.receipt);
    const key = canonicalJson([actor.id, commandId]);
    const running = this.pending.get(key);
    if (running)
      return running.intent === checked.intent
        ? running.work
        : Promise.resolve(reject(commandId, "idConflict"));
    const work = this.run(input, request, checked.intent).finally(() => this.pending.delete(key));
    this.pending.set(key, { intent: checked.intent, work });
    return work;
  }

  private async run(
    { actor, commandId }: WritingRequest,
    request: WritingGenerate,
    intent: string,
  ): Promise<CommandReceipt> {
    const { store } = this;
    const { target, task } = request;
    const selected = store.db.transaction(() => {
      const project = readProject(store.db, target.projectId);
      if (!project || project.environmentId !== store.writer.environmentId)
        return reject(commandId, "notFound");
      if (target.kind === "thread") {
        const thread = readThread(store.db, target.threadId);
        if (thread?.projectId !== target.projectId || thread.deletedAt !== undefined)
          return reject(commandId, "notFound");
      } else if (task === "threadTitle") return reject(commandId, "invalidState");
      const layer = {
        kind: "project",
        environmentId: project.environmentId,
        projectId: project.id,
      } as const;
      const field = WRITING_MODEL_SETTINGS[task];
      const view = settingsSnapshot(store, { target: layer, checkout: null });
      const readback = view && readSetting(view, { field, target: layer, checkout: null });
      const model = v.safeParse(WritingModelSelectionSchema, readback?.effective.value);
      // No target is selected for this purpose. The coding thread's model is never used instead.
      if (!readback || !model.success) return reject(commandId, "invalidState");
      return {
        model: model.output,
        setting: {
          field,
          sourceVersion: readback.effective.sourceVersion,
          readVersion: readback.readVersion,
        },
      };
    })();
    if ("commandId" in selected) return selected;
    const instance = await this.host.instance(actor, target.projectId, selected.model.instanceId);
    const scope = authorizationTarget(target);
    const dispatched = store.db.transaction(() => {
      const again = checkCommand(
        { actor, commandId, transaction: store },
        REQUEST_METHODS.generateWriting,
        request,
        scope,
      );
      if (again.receipt) return again.receipt;
      const accepted = { requestId: commandId, actor: actor.id, intent, request, ...selected };
      const refusal = checkWritingInstance(instance, selected.model);
      const permit = instance && !refusal ? writingPermit(instance) : null;
      if (!instance || !permit)
        return record(store, accepted, {
          kind: "refused",
          refusal: refusal ?? refused("staleCapability"),
        });
      const operation: WritingOperation = {
        ...accepted,
        family: instance.family,
        configurationVersion: instance.configurationVersion,
        capabilityVersion: instance.capabilityVersion,
        deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
        state: { kind: "dispatched" },
      };
      if (!admitsWritingPermit(operation, instance, permit))
        return record(store, accepted, { kind: "refused", refusal: refused("staleCapability") });
      store.db.run("INSERT INTO writing_operations VALUES(?,?,?)", [
        operation.actor,
        operation.requestId,
        JSON.stringify(operation),
      ]);
      const key = [canonicalJson(target), task] as const;
      const latest = store.db
        .query<{ version: string }, [string, string]>(
          "SELECT version FROM writing_sources WHERE target=? AND task=?",
        )
        .get(...key);
      if (!latest || BigInt(latest.version) < BigInt(request.source.version))
        store.db.run("INSERT OR REPLACE INTO writing_sources VALUES(?,?,?)", [
          ...key,
          request.source.version,
        ]);
      return { operation, instance, permit };
    })();
    if ("commandId" in dispatched) {
      store.sync.notify();
      return dispatched;
    }
    const { operation, permit } = dispatched;
    const model: SessionSetup["model"] = {
      id: operation.model.modelId,
      options: operation.model.options,
    };
    let generated: Generated;
    try {
      generated = interpret(
        await dispatched.instance.generate(permit, {
          kind: "service",
          capability: "generateText",
          deliveryId: operation.deliveryId,
          request: {
            kind: "generateText",
            prompt: writingPrompt(task, request.source.text),
            task,
            model,
          },
        }),
      );
    } catch {
      // The call was written and its reply never arrived. Nothing proves the model did not run.
      generated = { kind: "unknown" };
    }
    const receipt = store.db.transaction(() =>
      settle(
        store,
        operation,
        generated.kind === "generated" ? this.apply(operation, generated.text) : generated,
      ),
    )();
    store.sync.notify();
    return receipt;
  }

  /** Writes the title or draft only when neither the source nor the destination moved meanwhile. */
  private apply(operation: WritingOperation, text: string): WritingOutcome {
    const { store } = this;
    const { target, task, source, destinationVersion } = operation.request;
    const key = [canonicalJson(target), task] as const;
    const thread = target.kind === "thread" ? readThread(store.db, target.threadId) : null;
    const draft = readWritingDraft(store, target, task);
    // The thread was deleted while the model was writing. Its title and drafts take no new text.
    if (target.kind === "thread" && (!thread || thread.deletedAt !== undefined))
      return { kind: "refused", refusal: refused("invalidState") };
    const current = task === "threadTitle" && thread ? thread.version : (draft?.version ?? zero);
    const latest = store.db
      .query<{ version: string }, [string, string]>(
        "SELECT version FROM writing_sources WHERE target=? AND task=?",
      )
      .get(...key)?.version;
    const changed: ("source" | "destination")[] = [];
    if (latest !== source.version) changed.push("source");
    if (current !== destinationVersion) changed.push("destination");
    const [first, ...rest] = changed;
    if (first)
      return {
        kind: "completed",
        text,
        status: "stale",
        changed: [first, ...rest],
        destinationVersion: current,
      };
    if (task === "threadTitle" && thread) {
      if (thread.title === text)
        return { kind: "completed", text, status: "applied", destinationVersion: current };
      const renamed = v.parse(ThreadSchema, { ...thread, title: text, version: next(current) });
      store.db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(renamed), thread.id]);
      store.sync.record([{ objectType: "thread", value: renamed }]);
      return { kind: "completed", text, status: "applied", destinationVersion: renamed.version };
    }
    const saved: WritingDraft = {
      text,
      version: next(current),
      sourceVersion: source.version,
      requestId: operation.requestId,
    };
    store.db.run("INSERT OR REPLACE INTO writing_drafts VALUES(?,?,?)", [
      ...key,
      JSON.stringify(saved),
    ]);
    return { kind: "completed", text, status: "applied", destinationVersion: saved.version };
  }
}
