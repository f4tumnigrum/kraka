import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  canonicalJson,
  CommandIdSchema,
  CommandReceiptSchema,
  encodeForgeReviewCommand,
  FORGE_REVIEW_MARKER_PREFIX,
  ForgeFileKeySchema,
  ForgeReadMarkSchema,
  ForgeRepositorySchema,
  ForgeReviewWriteRequestSchema,
  ForgeReviewWriteSchema,
  markForgeReviewBody,
  ObjectVersionSchema,
  PrincipalIdSchema,
  readForgeReviewBody,
  REQUEST_METHODS,
  ThreadIdSchema,
  type CommandId,
  type CommandReceipt,
  type ForgeFileKey,
  type ForgeFileReading,
  type ForgeFileReadingRequest,
  type ForgeFileValue,
  type ForgeMarkRequest,
  type ForgeReadResult,
  type ForgeRepository,
  type ForgeReviewPublication,
  type ForgeReviewRefusal,
  type ForgeReviewWrite,
  type ForgeReviewWriteRequest,
  type PrincipalId,
  type ThreadId,
} from "@kraka/protocol";
import { checkCommand, recordCommand, reject, type LocalActor } from "../store/command-receipts";
import { readReceipt, readThread, type FirstSendStore } from "../store/first-send-store";
import {
  compareForgeFile,
  readStoredForgeMark,
  sameForgeRepository,
  updateForgeMark,
  type FileMarkReceipt,
  type ForgeMarkRow,
} from "./forge";
import {
  forgeUnavailableView,
  type GitHubAccountContext,
  type GitHubAccounts,
} from "./forge-account";
import { PUBLISH_MARKER_PREFIX } from "./forge-marker";
import { ForgeReadFailure, readFileAnswer, readPull } from "./forge-pull-github";
import { readForgeMarkRows, storedMark } from "./forge-pull-reads";
import * as github from "./forge-review-github";
import type { Sent } from "./forge-review-github";

export const forgeReviewTables = `
CREATE TABLE IF NOT EXISTS forge_mark_receipts(actor TEXT NOT NULL, command TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(actor, command)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS forge_review_writes(actor TEXT NOT NULL, command TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(actor, command)) WITHOUT ROWID;
`;

const markReceipt = v.strictObject({
  commandId: CommandIdSchema,
  threadId: ThreadIdSchema,
  baseVersion: ObjectVersionSchema,
  row: v.strictObject({
    owner: PrincipalIdSchema,
    file: ForgeFileKeySchema,
    version: ObjectVersionSchema,
    mark: ForgeReadMarkSchema,
  }),
});
function readMarkReceipt(db: Database, actor: PrincipalId, commandId: CommandId) {
  const row = db
    .query<{ data: string }, [string, string]>(
      "SELECT data FROM forge_mark_receipts WHERE actor=? AND command=?",
    )
    .get(actor, commandId);
  return row ? (v.parse(markReceipt, JSON.parse(row.data)) satisfies FileMarkReceipt) : null;
}
const markKey = (owner: PrincipalId, file: ForgeFileKey) =>
  [
    owner,
    file.accountId,
    file.pull.repository.host,
    file.pull.repository.id,
    file.pull.number,
    file.path,
    file.headOid,
  ] as const;
/** The row saved under exactly this owner and key. A row that cannot be read is reported, never replaced. */
function readMarkRow(db: Database, owner: PrincipalId, file: ForgeFileKey) {
  const row = db
    .query<{ data: string }, [string, string, string, string, number, string, string]>(
      "SELECT data FROM forge_file_marks WHERE owner=? AND account=? AND host=? AND repository=? AND pull=? AND path=? AND head=?",
    )
    .get(...markKey(owner, file));
  if (!row) return { kind: "none" } as const;
  let raw: unknown;
  try {
    raw = JSON.parse(row.data);
  } catch {
    return { kind: "invalid" } as const;
  }
  const stored = readStoredForgeMark(raw);
  return stored.kind === "current" ? stored : ({ kind: "invalid" } as const);
}
function markResult(row: ForgeMarkRow): ForgeReadResult {
  return row.mark.kind === "marked"
    ? compareForgeFile(row.mark, row.mark.value)
    : { kind: row.mark.kind };
}

/** Everything a review write asks of the platform. Tests may replace single calls. */
export const githubReviewDriver = { readPull, readFileAnswer, ...github };
export type ReviewDriver = typeof githubReviewDriver;

/** How far the platform's clock may run behind the environment's when looking for a lost write. */
const CLOCK_ALLOWANCE_MS = 600_000;
const DISCUSSION_PAGES = 5;
const instant = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const writeRow = v.strictObject({
  actor: PrincipalIdSchema,
  commandId: CommandIdSchema,
  /** The account and repository the write was reserved for. */
  accountId: v.pipe(v.string(), v.minLength(1)),
  repository: ForgeRepositorySchema,
  request: ForgeReviewWriteRequestSchema,
  reservedAt: instant,
  /** Platform IDs the write's own answer named. */
  platformIds: v.array(v.pipe(v.string(), v.minLength(1))),
  state: v.variant("kind", [
    /** Reserved before the network call. The call may or may not have been made. */
    v.strictObject({ kind: v.literal("issued") }),
    /** Sent once. The result is not proven yet. */
    v.strictObject({ kind: v.literal("unknown") }),
    v.strictObject({ kind: v.literal("settled"), write: ForgeReviewWriteSchema }),
  ]),
});
type WriteRow = v.InferOutput<typeof writeRow>;
function readWriteRow(db: Database, actor: PrincipalId, commandId: CommandId) {
  const row = db
    .query<{ data: string }, [string, string]>(
      "SELECT data FROM forge_review_writes WHERE actor=? AND command=?",
    )
    .get(actor, commandId);
  return row ? v.parse(writeRow, JSON.parse(row.data)) : null;
}
function saveWriteRow(db: Database, row: WriteRow) {
  db.query("INSERT OR REPLACE INTO forge_review_writes(actor,command,data) VALUES(?,?,?)").run(
    row.actor,
    row.commandId,
    JSON.stringify(v.parse(writeRow, row)),
  );
}

type Found = { publication: ForgeReviewPublication; ids: string[] };
type Plan = {
  /** A result that ends the command before anything is reserved, or null to go on. */
  precheck(): Promise<ForgeReviewWrite | null>;
  /** Setting a value the platform already holds needs no write. */
  settable: boolean;
  /** Looks for the command's result, by the IDs its answer named or by its unique evidence. */
  find(ids: readonly string[], reservedAt: number): Promise<Found | null>;
  send(): Promise<Sent<string>>;
};
const refused = (reason: ForgeReviewRefusal, sent = false): ForgeReviewWrite => ({
  kind: "refused",
  reason,
  sent,
});
const reserved = (text: string) =>
  text.includes(FORGE_REVIEW_MARKER_PREFIX) || text.includes(PUBLISH_MARKER_PREFIX);
function sameValue(a: ForgeFileValue, b: ForgeFileValue) {
  return a.kind === "deleted"
    ? b.kind === "deleted"
    : b.kind === "blob" && a.oid === b.oid && a.mode === b.mode;
}

function plan(
  account: GitHubAccountContext,
  driver: ReviewDriver,
  commandId: CommandId,
  intent: ForgeReviewWriteRequest,
): Plan {
  const { action, pull, headOid } = intent;
  const { number } = pull;
  const marker = encodeForgeReviewCommand(commandId);
  const mine = (author: { id: string } | null) => author?.id === account.accountId;
  const marked = (text: string) => readForgeReviewBody(text).marker === marker;
  const commentable = async (): Promise<ForgeReviewWrite | null> => {
    const facts = await driver.readPull(account, number);
    return facts.locked && account.push !== true ? refused("locked") : null;
  };
  switch (action.kind) {
    case "comment": {
      const shown = (comment: github.PlatformComment): Found => {
        const { text, ...rest } = comment;
        return {
          publication: {
            kind: "comment",
            comment: { ...rest, body: readForgeReviewBody(text).body },
          },
          ids: [comment.id],
        };
      };
      return {
        settable: false,
        precheck: async () => (reserved(action.body) ? refused("reservedText") : commentable()),
        async find(ids, reservedAt) {
          const [known] = ids;
          if (known !== undefined) {
            const comment = await driver.readIssueComment(account, number, known);
            return comment && mine(comment.author) && marked(comment.text) ? shown(comment) : null;
          }
          const listed = await driver.listIssueComments(
            account,
            number,
            Math.max(0, reservedAt - CLOCK_ALLOWANCE_MS),
          );
          const matches = listed.comments.filter(
            (comment) => mine(comment.author) && marked(comment.text),
          );
          const [only] = matches;
          return listed.complete && matches.length === 1 && only ? shown(only) : null;
        },
        send: () =>
          driver.createIssueComment(account, number, markForgeReviewBody(action.body, marker)),
      };
    }
    case "editComment": {
      const current = () => driver.readIssueComment(account, number, action.commentId);
      /** An edit keeps the marker the comment was published with. A comment without one stays without. */
      const target = (text: string) => {
        const kept = readForgeReviewBody(text).marker;
        return kept === null ? action.body : markForgeReviewBody(action.body, kept);
      };
      let seen = "";
      return {
        settable: true,
        async precheck() {
          if (reserved(action.body)) return refused("reservedText");
          const blocked = await commentable();
          if (blocked) return blocked;
          const comment = await current();
          if (!comment) return refused("targetMissing");
          if (!mine(comment.author)) return refused("notAuthor");
          seen = comment.text;
          return null;
        },
        async find() {
          const comment = await current();
          if (!comment || !mine(comment.author) || comment.text !== target(comment.text))
            return null;
          const { text: _, ...rest } = comment;
          return {
            publication: { kind: "comment", comment: { ...rest, body: action.body } },
            ids: [comment.id],
          };
        },
        // The text read before the reservation decides the marker. Sending is the one request.
        send: () => driver.editIssueComment(account, action.commentId, target(seen)),
      };
    }
    case "reply":
    case "resolve":
    case "reopen": {
      const { discussionId } = action;
      const discussion = async (before: string | null = null) => {
        const read = await driver.readDiscussion(account, discussionId, before);
        return read && read.number === number ? read.thread : null;
      };
      const exists = async (): Promise<ForgeReviewWrite | null> =>
        (await discussion()) ? null : refused("targetMissing");
      if (action.kind !== "reply") {
        const resolved = action.kind === "resolve";
        return {
          settable: true,
          precheck: async () => {
            await driver.readPull(account, number);
            return exists();
          },
          async find() {
            const thread = await discussion();
            return thread?.resolved === resolved
              ? { publication: { kind: "discussion", discussionId, resolved }, ids: [discussionId] }
              : null;
          },
          send: () => driver.setDiscussionResolved(account, discussionId, resolved),
        };
      }
      return {
        settable: false,
        async precheck() {
          if (reserved(action.body)) return refused("reservedText");
          return (await commentable()) ?? exists();
        },
        async find(ids, reservedAt) {
          const [known] = ids;
          const matches: github.PlatformReply[] = [];
          let before: string | null = null;
          for (let page = 0; ; page++) {
            // Pages run from the newest replies backwards. Stop once they predate the reservation.
            if (page === DISCUSSION_PAGES) return null;
            const thread = await discussion(before);
            if (!thread) return null;
            for (const comment of thread.comments)
              if (
                mine(comment.author) &&
                marked(comment.body) &&
                (known === undefined || comment.id === known)
              )
                matches.push(comment);
            const [oldest] = thread.comments;
            if (
              thread.older === null ||
              (oldest && oldest.createdAt < reservedAt - CLOCK_ALLOWANCE_MS)
            ) {
              if (thread.older === null && thread.commentsTruncated) return null;
              break;
            }
            before = thread.older;
          }
          const [only] = matches;
          if (matches.length !== 1 || !only) return null;
          const { replyTo: _, body, ...rest } = only;
          return {
            publication: {
              kind: "reply",
              discussionId,
              comment: { ...rest, body: readForgeReviewBody(body).body },
            },
            ids: [only.id],
          };
        },
        send: () =>
          driver.replyToDiscussion(account, discussionId, markForgeReviewBody(action.body, marker)),
      };
    }
    case "review": {
      const drafts = action.comments.map(({ anchor, body }) => ({
        path: anchor.file.path,
        side: anchor.side,
        line: anchor.line,
        body,
      }));
      const inline = action.comments;
      async function anchors(): Promise<ForgeReviewWrite | null> {
        const stale: number[] = [];
        const values = new Map<string, Awaited<ReturnType<ReviewDriver["readFileAnswer"]>>>();
        const patches = new Map<string, Awaited<ReturnType<ReviewDriver["readFilePatch"]>>>();
        for (const [index, { anchor }] of inline.entries()) {
          const { file } = anchor;
          if (
            file.accountId !== account.accountId ||
            file.pull.number !== number ||
            !sameForgeRepository(file.pull.repository, pull.repository) ||
            file.headOid !== headOid
          )
            return refused("anchorMismatch");
          const value =
            values.get(file.path) ?? (await driver.readFileAnswer(account, headOid, file.path));
          values.set(file.path, value);
          if (value.kind === "noAnswer") return refused("anchorUnverified");
          const shown: ForgeFileValue =
            value.kind === "blob" ? { kind: "blob", oid: value.oid, mode: value.mode } : value;
          if (!sameValue(anchor.value, shown)) return refused("anchorMismatch");
          const patch =
            patches.get(file.path) ?? (await driver.readFilePatch(account, number, file.path));
          patches.set(file.path, patch);
          if (patch.kind === "incomplete" || (patch.kind === "found" && patch.patch === null))
            return refused("anchorUnverified");
          if (
            patch.kind === "absent" ||
            patch.patch === null ||
            !github.patchLines(patch.patch)[anchor.side].has(anchor.line)
          )
            stale.push(index);
        }
        return stale.length ? { kind: "staleLine", anchors: stale } : null;
      }
      return {
        settable: false,
        async precheck() {
          if (reserved(action.body) || action.comments.some((comment) => reserved(comment.body)))
            return refused("reservedText");
          if (action.decision !== "approve" && !/\S/.test(action.body) && !action.comments.length)
            return refused("emptyReview");
          const facts = await driver.readPull(account, number);
          const moved = (now: typeof facts.summary): ForgeReviewWrite | null =>
            now.headOid === headOid
              ? null
              : { kind: "staleRevision", headOid: now.headOid, baseOid: now.baseOid };
          const { summary } = facts;
          if (moved(summary)) return moved(summary);
          if (summary.state !== "open") return refused(summary.state);
          if (mine(summary.author)) return refused("ownPullRequest");
          if (facts.locked && account.push !== true) return refused("locked");
          const checked = await anchors();
          if (checked) return checked;
          // The patch was read between two readings of the pull request. Both must show the reviewed head.
          const after = (await driver.readPull(account, number)).summary;
          return after.baseOid === summary.baseOid
            ? moved(after)
            : { kind: "staleRevision", headOid: after.headOid, baseOid: after.baseOid };
        },
        async find(ids) {
          const [known] = ids;
          let review: github.PlatformReview | null;
          if (known !== undefined) review = await driver.readReview(account, number, known);
          else {
            const listed = await driver.listReviews(account, number);
            const matches = listed.reviews.filter(
              (row) => row.authorId === account.accountId && marked(row.text),
            );
            review = listed.complete && matches.length === 1 ? (matches[0] ?? null) : null;
          }
          if (
            !review ||
            review.authorId !== account.accountId ||
            !marked(review.text) ||
            review.commitOid !== headOid ||
            review.decision !== action.decision
          )
            return null;
          const inline = await driver.readReviewComments(account, number, review.id);
          if (!inline || inline.length !== drafts.length) return null;
          const left = [...inline];
          const comments = [];
          for (const draft of drafts) {
            // The review is identified by its marker. Its inline comments only have to sit where they were put.
            const here = (row: github.PlatformInline) =>
              row.path === draft.path && row.side === draft.side && row.line === draft.line;
            const exact = left.findIndex((row) => here(row) && row.body === draft.body);
            const at = exact < 0 ? left.findIndex(here) : exact;
            const [row] = at < 0 ? [] : left.splice(at, 1);
            if (!row) return null;
            comments.push({ id: row.id, ...draft, body: row.body });
          }
          return {
            publication: {
              kind: "review",
              reviewId: review.id,
              commitOid: headOid,
              decision: action.decision,
              body: readForgeReviewBody(review.text).body,
              comments,
            },
            ids: [review.id],
          };
        },
        send: () =>
          driver.createReview(account, number, {
            commitOid: headOid,
            decision: action.decision,
            body: markForgeReviewBody(action.body, marker),
            comments: drafts,
          }),
      };
    }
  }
}

/**
 * Publishes one review command at most once. The intent is saved and reserved before the only
 * network write. A result is final only when the platform's answer was read back, when the
 * platform refused the write, or when a later reading finds the command's unique evidence.
 * Anything else stays unknown and is never sent again.
 */
export async function submitReviewWrite({
  actor,
  account,
  commandId,
  intent,
  driver = githubReviewDriver,
  store,
  now = Date.now,
}: {
  actor: LocalActor;
  account: GitHubAccountContext;
  commandId: CommandId;
  intent: ForgeReviewWriteRequest;
  driver?: ReviewDriver;
  store: FirstSendStore;
  now?: () => number;
}): Promise<CommandReceipt> {
  const method = REQUEST_METHODS.writeForgeReview;
  const target = { kind: "thread", threadId: intent.threadId } as const;
  const context = { actor, commandId, transaction: store };
  const additional = [...method.additionalPermissions];
  const { db } = store;
  const accept = (write: ForgeReviewWrite) =>
    v.parse(CommandReceiptSchema, {
      kind: "accepted",
      commandId,
      result: { kind: "forgeReviewWrite", write },
    });
  /** A final result and the command's receipt commit together. */
  const settle = (row: WriteRow, write: ForgeReviewWrite) =>
    recordCommand(
      context,
      method,
      intent,
      target,
      () => {
        saveWriteRow(db, { ...row, state: { kind: "settled", write } });
        return { kind: "forgeReviewWrite", write };
      },
      additional,
    );
  const published = (row: WriteRow, found: Found, proof: "response" | "reconciled") =>
    settle(
      { ...row, platformIds: found.ids },
      {
        kind: "published",
        accountId: account.accountId,
        pull: intent.pull,
        proof,
        publication: found.publication,
      },
    );
  const pending = (row: WriteRow) =>
    accept({ kind: "deliveryUnknown", platformIds: row.platformIds });

  const checked = checkCommand(context, method, intent, target, additional);
  if (checked.receipt) return checked.receipt;
  const steps = plan(account, driver, commandId, intent);
  const existing = readWriteRow(db, actor.id, commandId);
  if (existing) {
    if (canonicalJson(existing.request) !== canonicalJson(intent))
      return reject(commandId, "idConflict");
    if (existing.state.kind === "settled") return accept(existing.state.write);
    if (
      existing.accountId !== account.accountId ||
      !sameForgeRepository(existing.repository, account.repository)
    )
      return accept({ kind: "accountChanged", accountId: account.accountId });
    // The write may already have been sent. Only reading is left.
    const found = await steps.find(existing.platformIds, existing.reservedAt);
    return found ? published(existing, found, "reconciled") : pending(existing);
  }

  const stopped = await steps.precheck();
  if (stopped) return accept(stopped);
  const fresh: WriteRow = {
    actor: actor.id,
    commandId,
    accountId: account.accountId,
    repository: account.repository,
    request: intent,
    reservedAt: now(),
    platformIds: [],
    state: { kind: "issued" },
  };
  if (steps.settable) {
    const held = await steps.find([], fresh.reservedAt);
    if (held) return published(fresh, held, "reconciled");
  }
  const raced = db
    .transaction(() => {
      const again = checkCommand(context, method, intent, target, additional);
      if (again.receipt) return again.receipt;
      if (readWriteRow(db, actor.id, commandId)) return reject(commandId, "idConflict");
      saveWriteRow(db, fresh);
      return null;
    })
    .immediate();
  if (raced) return raced;

  let sent: Sent<string>;
  try {
    sent = await steps.send();
  } catch {
    sent = { kind: "unknown" };
  }
  if (sent.kind === "refused") return settle(fresh, refused(sent.reason, true));
  const row: WriteRow = {
    ...fresh,
    platformIds: sent.kind === "applied" ? [sent.value] : [],
    state: { kind: "unknown" },
  };
  saveWriteRow(db, row);
  let found: Found | null;
  try {
    found = await steps.find(row.platformIds, row.reservedAt);
  } catch {
    found = null;
  }
  if (!found) return pending(row);
  return published(row, found, sent.kind === "applied" ? "response" : "reconciled");
}

type Options = {
  store: FirstSendStore;
  accounts?: Pick<GitHubAccounts, "withGitHubAccount">;
  driver?: ReviewDriver;
  now?: () => number;
};
type Asker = {
  actor: LocalActor;
  /** The person the acting device belongs to. Marks are theirs, whichever device saved them. */
  owner: PrincipalId;
};
type Elsewhere = Extract<ForgeFileReading, { kind: "repositoryChanged" | "unavailable" }>;

/** File marks and review writes for one environment. */
export class ForgeReviews {
  private readonly store: FirstSendStore;
  private readonly accounts: Pick<GitHubAccounts, "withGitHubAccount">;
  private readonly driver: ReviewDriver;
  private readonly now: () => number;
  /** Requests under one command ID run one after another, so the second sees what the first saved. */
  private readonly running = new Map<string, Promise<unknown>>();
  constructor(options: Options) {
    this.store = options.store;
    this.accounts = options.accounts ?? {
      withGitHubAccount: (scope, read) =>
        options.store.services.forge.withGitHubAccount(scope, read),
    };
    this.driver = options.driver ?? githubReviewDriver;
    this.now = options.now ?? Date.now;
  }

  /**
   * Runs under the account of the thread's project. Authority comes from the thread, so the
   * project gate in the account service is answered with the thread's own right.
   * Null means the thread is not there for this asker.
   */
  private async account<T>(
    actor: LocalActor,
    threadId: ThreadId,
    repository: ForgeRepository,
    run: (context: GitHubAccountContext) => Promise<T>,
  ): Promise<T | Elsewhere | null> {
    const thread = readThread(this.store.db, threadId);
    if (!thread) return null;
    const viewer: LocalActor = {
      ...actor,
      allows: (right, target) =>
        right === "thread.view" &&
        target.kind === "project" &&
        target.projectId === thread.projectId
          ? actor.allows(right, { kind: "thread", threadId })
          : actor.allows(right, target),
    };
    const result = await this.accounts.withGitHubAccount(
      { actor: viewer, projectId: thread.projectId, repository },
      async (context) => {
        try {
          return { kind: "ran", value: await run(context) } as const;
        } catch (error) {
          if (error instanceof ForgeReadFailure) return forgeUnavailableView(error.reason);
          throw error;
        }
      },
    );
    switch (result.kind) {
      case "completed":
        return result.value.kind === "ran" ? result.value.value : result.value;
      case "notFound":
        return null;
      case "repositoryChanged":
        return { kind: "repositoryChanged", repository: result.repository };
      case "unavailable":
        return forgeUnavailableView(result.reason);
    }
  }

  /**
   * Reads the asker's mark for one key. With `compareHeadOid` the saved value is compared with
   * the file at that other head. Neither row is written.
   */
  async readFileMark({
    actor,
    owner,
    request,
  }: Asker & { request: ForgeFileReadingRequest }): Promise<ForgeFileReading | null> {
    const { file, threadId } = request;
    if (!actor.allows("thread.view", { kind: "thread", threadId })) return null;
    return this.account(actor, threadId, file.pull.repository, async (context) => {
      if (file.accountId !== context.accountId)
        return { kind: "accountChanged", accountId: context.accountId } as const;
      const stored = storedMark(owner, file, readForgeMarkRows(this.store.db, owner, file));
      const comparedHeadOid = request.compareHeadOid ?? file.headOid;
      const result: ForgeReadResult =
        stored.mark.kind === "marked"
          ? compareForgeFile(
              stored.mark,
              await this.store.services.pulls
                .driver(context)
                .readFile({ ...file, headOid: comparedHeadOid }),
            )
          : stored.markVersion === "0" && stored.legacy === "noBaseline"
            ? { kind: "noBaseline" }
            : { kind: "unmarked" };
      return {
        kind: "read",
        principalId: owner,
        file,
        version: stored.markVersion,
        result,
        comparedHeadOid,
        legacy: stored.legacy,
      } as const;
    });
  }

  /** Saves or clears the asker's mark on exactly the key the device shows, with its receipt, in one transaction. */
  async markFile({
    actor,
    owner,
    commandId,
    request,
  }: Asker & { commandId: CommandId; request: ForgeMarkRequest }): Promise<CommandReceipt> {
    const method = REQUEST_METHODS.markForgeFile;
    const { file, threadId } = request;
    const target = { kind: "thread", threadId } as const;
    const context = { actor, commandId, transaction: this.store };
    const { db } = this.store;
    const accept = (reading: ForgeFileReading) =>
      v.parse(CommandReceiptSchema, {
        kind: "accepted",
        commandId,
        result: { kind: "forgeFileReading", reading },
      });
    const crossRepository: CommandReceipt = {
      kind: "rejected",
      commandId,
      failure: { kind: "crossRepository" },
    };
    const first = checkCommand(context, method, request, target);
    if (first.receipt?.kind === "rejected" && first.receipt.failure.kind === "missingPermission")
      return first.receipt;
    if (request.mark.kind === "noBaseline") return reject(commandId, "invalidState");
    const bound = await this.account(actor, threadId, file.pull.repository, async (context) => ({
      kind: "bound" as const,
      accountId: context.accountId,
      repository: context.repository,
    }));
    if (!bound) return reject(commandId, "notFound");
    if (bound.kind === "repositoryChanged") return crossRepository;
    if (bound.kind !== "bound") return accept(bound);
    const committed = db
      .transaction((): CommandReceipt => {
        const checked = checkCommand(context, method, request, target);
        const receipt = readReceipt(db, actor.id, commandId);
        if (checked.receipt && !receipt) return checked.receipt;
        const prior = readMarkReceipt(db, actor.id, commandId);
        // The ID already names a command that is not a file mark.
        if (receipt && !prior) return reject(commandId, "idConflict");
        const previous = readMarkRow(db, owner, file);
        if (previous.kind === "invalid") return reject(commandId, "invalidState");
        const outcome = updateForgeMark(
          previous.kind === "current" ? previous.row : null,
          { owner, repository: bound.repository, threadId },
          bound.accountId,
          commandId,
          request,
          prior,
        );
        if (outcome.kind === "rejected")
          return outcome.reason === "crossRepository"
            ? crossRepository
            : reject(commandId, outcome.reason === "idConflict" ? "idConflict" : "invalidState");
        const view = (row: ForgeMarkRow) =>
          accept({
            kind: "read",
            principalId: owner,
            file: row.file,
            version: row.version,
            result: markResult(row),
            comparedHeadOid: row.file.headOid,
            legacy: storedMark(owner, row.file, readForgeMarkRows(db, owner, row.file)).legacy,
          });
        if (outcome.kind === "replay") return receipt?.receipt ?? view(outcome.receipt.row);
        // A cleared mark stays as a row, so its version keeps counting and an old receipt cannot bring it back.
        db.query(
          "INSERT OR REPLACE INTO forge_file_marks(owner,account,host,repository,pull,path,head,data) VALUES(?,?,?,?,?,?,?,?)",
        ).run(...markKey(owner, file), JSON.stringify(outcome.row));
        db.query("INSERT INTO forge_mark_receipts(actor,command,data) VALUES(?,?,?)").run(
          actor.id,
          commandId,
          JSON.stringify(outcome.receipt),
        );
        const saved = view(outcome.row);
        db.query("INSERT INTO receipts(actor,command,intent,data) VALUES(?,?,?,?)").run(
          actor.id,
          commandId,
          checked.intent,
          JSON.stringify(saved),
        );
        this.store.beforeCommit?.(method.method);
        return saved;
      })
      .immediate();
    this.store.sync.notify();
    return committed;
  }

  /** Checks the thread's write authority, binds the project's account and repository, then submits once. */
  submit({
    actor,
    commandId,
    request,
  }: {
    actor: LocalActor;
    commandId: CommandId;
    request: ForgeReviewWriteRequest;
  }): Promise<CommandReceipt> {
    const key = actor.id + "\0" + commandId;
    const run = async (): Promise<CommandReceipt> => {
      const method = REQUEST_METHODS.writeForgeReview;
      const target = { kind: "thread", threadId: request.threadId } as const;
      const checked = checkCommand(
        { actor, commandId, transaction: this.store },
        method,
        request,
        target,
        [...method.additionalPermissions],
      );
      if (checked.receipt) return checked.receipt;
      const result = await this.account(
        actor,
        request.threadId,
        request.pull.repository,
        (account) =>
          submitReviewWrite({
            actor,
            account,
            commandId,
            intent: request,
            driver: this.driver,
            store: this.store,
            now: this.now,
          }),
      );
      if (!result) return reject(commandId, "notFound");
      return "commandId" in result
        ? result
        : v.parse(CommandReceiptSchema, {
            kind: "accepted",
            commandId,
            result: { kind: "forgeReviewWrite", write: result },
          });
    };
    const work = (this.running.get(key) ?? Promise.resolve()).then(run, run);
    this.running.set(key, work);
    const done = () => {
      if (this.running.get(key) === work) this.running.delete(key);
    };
    work.then(done, done);
    return work;
  }
}
