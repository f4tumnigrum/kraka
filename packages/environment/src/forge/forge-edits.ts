import * as v from "valibot";
import {
  AttemptIdSchema,
  canonicalJson,
  ForgeEditProgressSchema,
  ForgeEditPullSchema,
  PrincipalIdSchema,
  REQUEST_METHODS,
  type AttemptId,
  type CommandId,
  type CommandReceipt,
  type ForgeEditProgress,
  type ForgeEditPull,
  type ForgePullText,
  type ThreadId,
} from "@kraka/protocol";
import { checkCommand, recordCommand, type LocalActor } from "../store/command-receipts";
import { readThread, type FirstSendStore } from "../store/first-send-store";
import {
  countReservedMarkerText,
  hasReservedMarkerText,
  splitPublishMarker,
  withPublishMarker,
} from "./forge-marker";
import { readPublication, readPullThreadLinks } from "./forge-publication-store";
import { scopedPullDriver, type PullTextEdit, type PullTextRead } from "./forge-pulls";

type RawText = { title: string; rawBody: string };
type Target = { title?: string | undefined; rawBody?: string | undefined };
export type PullEditPlan =
  | { kind: "conflict" }
  /** GitHub already holds every requested value. Nothing is written. */
  | { kind: "satisfied"; target: Target }
  | { kind: "write"; patch: { title?: string; body?: string }; target: Target };
/** Compares what the person saw with what GitHub holds now, then names the one write still needed. */
export function planPullEdit(input: {
  seen: RawText;
  changes: ForgeEditPull["changes"];
  current: RawText;
  /** The creation marker this environment knows the pull request carries. */
  expectedMarker: CommandId | null;
}): PullEditPlan {
  const { seen, changes, current, expectedMarker } = input;
  if (current.title !== seen.title || current.rawBody !== seen.rawBody) return { kind: "conflict" };
  const target: Target = {};
  if (changes.title !== undefined) target.title = changes.title;
  if (changes.body !== undefined) {
    const { marker } = splitPublishMarker(current.rawBody);
    // A marker that is missing, replaced or repeated means someone rewrote the system line.
    if (
      (expectedMarker !== null && marker !== expectedMarker) ||
      countReservedMarkerText(current.rawBody) !== (marker === null ? 0 : 1)
    )
      return { kind: "conflict" };
    target.rawBody = marker === null ? changes.body : withPublishMarker(changes.body, marker);
  }
  if (matchesTarget(target, current)) return { kind: "satisfied", target };
  return {
    kind: "write",
    target,
    patch: {
      ...(target.title === undefined ? {} : { title: target.title }),
      ...(target.rawBody === undefined ? {} : { body: target.rawBody }),
    },
  };
}
function matchesTarget(target: Target, current: RawText) {
  return (
    (target.title === undefined || target.title === current.title) &&
    (target.rawBody === undefined || target.rawBody === current.rawBody)
  );
}
export function pullText(read: RawText & { checkedAt: number }): ForgePullText {
  return {
    title: read.title,
    body: splitPublishMarker(read.rawBody).body,
    rawBody: read.rawBody,
    checkedAt: read.checkedAt,
  };
}
type Settled =
  | { disposition: "verified" | "changedAfterWrite"; current: ForgePullText }
  | { disposition: "failed"; reason: string; current?: ForgePullText }
  | { disposition: "verify"; reason: string; current?: ForgePullText };
/** Matching text is reported as saved. It never says who wrote it. */
export function settlePullEdit(
  target: Target,
  write: Pick<PullTextEdit, "kind"> & { reason?: string },
  readback: ForgePullText | null,
): Settled {
  const current = readback ? { current: readback } : {};
  if (write.kind === "refused")
    return { disposition: "failed", reason: write.reason ?? "refused", ...current };
  if (readback && matchesTarget(target, readback))
    return { disposition: "verified", current: readback };
  if (write.kind === "confirmed" && readback)
    return { disposition: "changedAfterWrite", current: readback };
  return {
    disposition: "verify",
    reason: write.kind === "confirmed" ? "readbackUnavailable" : (write.reason ?? "unknown"),
    ...current,
  };
}

function reject(
  commandId: CommandId,
  kind: "notFound" | "invalidState" | "idConflict" | "crossRepository",
): CommandReceipt {
  return { kind: "rejected", commandId, failure: { kind } };
}
const stored = v.strictObject({
  owner: PrincipalIdSchema,
  request: ForgeEditPullSchema,
  attemptId: v.nullable(AttemptIdSchema),
  target: v.strictObject({ title: v.optional(v.string()), rawBody: v.optional(v.string()) }),
  progress: ForgeEditProgressSchema,
});
type Stored = v.InferOutput<typeof stored>;
export type PullEditHold = {
  commandId: CommandId;
  attemptId: AttemptId;
  outcome: PullTextEdit["kind"];
};

/** Edits the title or body of a known pull request, one edit at a time for each pull request. */
export class ForgePullEdits {
  clock: () => number = Date.now;
  /** A worker reaches this after its PATCH returned and before it reads back or saves. */
  hold: ((point: PullEditHold) => Promise<void>) | undefined;
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(private readonly store: FirstSendStore) {}

  private row(commandId: string) {
    const row = this.store.db
      .query<{ edit: string }, [string]>("SELECT edit FROM pull_edits WHERE command=?")
      .get(commandId);
    return row ? v.parse(stored, JSON.parse(row.edit)) : null;
  }
  private write(commandId: CommandId, edit: Stored) {
    const { pull } = edit.request;
    this.store.db.run(
      "INSERT INTO pull_edits(command,owner,thread,host,repository,number,edit) VALUES(?,?,?,?,?,?,?) ON CONFLICT(command) DO UPDATE SET edit=excluded.edit",
      [
        commandId,
        edit.owner,
        edit.request.threadId,
        pull.repository.host,
        pull.repository.id,
        pull.number,
        JSON.stringify(v.parse(stored, edit)),
      ],
    );
  }
  private serial<T>(request: ForgeEditPull, run: () => Promise<T>) {
    const { repository, number } = request.pull;
    const key = JSON.stringify([repository.host, repository.id, number]);
    const next = (this.queues.get(key) ?? Promise.resolve()).then(run, run);
    const tail = next.catch(() => {});
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return next;
  }
  get draining() {
    return [...this.queues.values()];
  }
  /** The marker a publication of this environment proved on this pull request, if any. */
  private expectedMarker(request: ForgeEditPull) {
    for (const link of readPullThreadLinks(this.store.db, request.pull)) {
      const step = readPublication(this.store.db, link.commandId)?.book.progress.steps.pullRequest;
      if (step?.kind === "done" && step.proof.marker !== null) return step.proof.marker;
    }
    return null;
  }
  private read(actor: LocalActor, request: ForgeEditPull) {
    return this.store.services.forge.withGitHubAccount(
      { actor, projectId: request.projectId, repository: request.pull.repository },
      (context) => scopedPullDriver(context, this.clock).readPullText(request.pull),
    );
  }

  async editPull({
    actor,
    commandId,
    request,
  }: {
    actor: LocalActor;
    commandId: CommandId;
    request: ForgeEditPull;
  }): Promise<CommandReceipt> {
    const method = REQUEST_METHODS.editForgePull;
    const target = { kind: "thread", threadId: request.threadId } as const;
    const context = { actor, transaction: this.store, commandId };
    const checked = checkCommand(context, method, request, target);
    if (checked.receipt?.kind === "rejected") return checked.receipt;
    const accepted = (edit: ForgeEditProgress): CommandReceipt => ({
      kind: "accepted",
      commandId,
      result: { kind: "forgeEdit", edit },
    });
    const same = (row: Stored) =>
      row.owner === actor.id && canonicalJson(row.request) === canonicalJson(request);
    const before = this.row(commandId);
    if (before && !same(before)) return reject(commandId, "idConflict");
    if (!before) {
      if (checked.receipt) return checked.receipt;
      const thread = readThread(this.store.db, request.threadId);
      if (!thread || thread.projectId !== request.projectId) return reject(commandId, "notFound");
      if (request.changes.body !== undefined && hasReservedMarkerText(request.changes.body))
        return reject(commandId, "invalidState");
    }
    return this.serial(request, async (): Promise<CommandReceipt> => {
      const known = this.row(commandId);
      if (known) {
        if (!same(known)) return reject(commandId, "idConflict");
        return accepted(await this.readBack(actor, commandId, known));
      }
      const key = { threadId: request.threadId, pull: request.pull };
      const base = { key, commandId, draft: request.changes };
      const record = (edit: Omit<Stored, "owner" | "request">) =>
        recordCommand(context, method, request, target, () => {
          this.write(commandId, { owner: actor.id, request, ...edit });
          return { kind: "forgeEdit", edit: edit.progress };
        });
      const read = await this.store.services.forge.withGitHubAccount(
        { actor, projectId: request.projectId, repository: request.pull.repository },
        async (context): Promise<CommandReceipt> => {
          const driver = scopedPullDriver(context, this.clock);
          const first = await driver.readPullText(request.pull);
          // Nothing was written and nothing is kept, so the same command may be sent again.
          if (first.kind !== "read") return reject(commandId, "invalidState");
          const current = pullText(first);
          if (!first.mayEdit)
            return record({
              attemptId: null,
              target: {},
              progress: { ...base, disposition: "failed", reason: "forbidden", current },
            });
          const plan = planPullEdit({
            seen: request.seen,
            changes: request.changes,
            current: first,
            expectedMarker: this.expectedMarker(request),
          });
          if (plan.kind !== "write")
            return record({
              attemptId: null,
              target: plan.kind === "satisfied" ? plan.target : {},
              progress: {
                ...base,
                disposition: plan.kind === "satisfied" ? "verified" : "conflict",
                current,
              },
            });
          const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
          // The intent and its one write right are durable before the PATCH leaves.
          const pending = record({
            attemptId,
            target: plan.target,
            progress: { ...base, disposition: "pending" },
          });
          if (pending.kind !== "accepted") return pending;
          const written = await driver
            .editPullText(request.pull, plan.patch, first.condition)
            .catch(
              () => ({ kind: "unknown", reason: "workerInterrupted", failure: null }) as const,
            );
          await this.hold?.({ commandId, attemptId, outcome: written.kind });
          const after = await driver
            .readPullText(request.pull)
            .catch(() => ({ kind: "unreadable", failure: null }) as const);
          return accepted(
            this.settle(commandId, attemptId, plan.target, written, after, {
              owner: actor.id,
              request,
            }),
          );
        },
      );
      if (read.kind === "completed") return read.value;
      const kept = this.row(commandId);
      if (kept) return accepted(kept.progress);
      return reject(
        commandId,
        read.kind === "notFound"
          ? "notFound"
          : read.kind === "repositoryChanged"
            ? "crossRepository"
            : "invalidState",
      );
    });
  }
  private settle(
    commandId: CommandId,
    attemptId: AttemptId,
    target: Target,
    written: Pick<PullTextEdit, "kind"> & { reason?: string },
    after: PullTextRead,
    origin: Pick<Stored, "owner" | "request">,
  ) {
    const { request } = origin;
    const base = {
      key: { threadId: request.threadId, pull: request.pull },
      commandId,
      draft: request.changes,
    };
    const settled = settlePullEdit(target, written, after.kind === "read" ? pullText(after) : null);
    const progress: ForgeEditProgress =
      settled.disposition === "verify"
        ? { ...base, ...settled, attemptId }
        : { ...base, ...settled };
    this.write(commandId, { ...origin, attemptId, target, progress });
    return progress;
  }
  /** A repeated command reads its record. An unsettled write is checked with one GET and never sent again. */
  private async readBack(actor: LocalActor, commandId: CommandId, row: Stored) {
    const { disposition } = row.progress;
    if (row.attemptId === null || (disposition !== "verify" && disposition !== "pending"))
      return row.progress;
    const read = await this.read(actor, row.request);
    const after: PullTextRead =
      read.kind === "completed" ? read.value : { kind: "unreadable", failure: null };
    const reason =
      row.progress.disposition === "verify" ? row.progress.reason : "workerInterrupted";
    return this.settle(
      commandId,
      row.attemptId,
      row.target,
      { kind: "unknown", reason },
      after,
      row,
    );
  }
  /** The stored progress of one edit command. This never calls GitHub. */
  operation(actor: Pick<LocalActor, "id">, threadId: ThreadId, operationId: CommandId) {
    const row = this.row(operationId);
    return row && row.owner === actor.id && row.request.threadId === threadId ? row.progress : null;
  }
}
