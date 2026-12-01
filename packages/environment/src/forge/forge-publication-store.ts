import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  ForgeBranchSchema,
  ForgeRepositorySchema,
  GitObjectIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  ThreadPullLinkSchema,
  WorkspaceTargetSchema,
  type AttemptId,
  type ForgeProof,
  type ForgePull,
  type ForgeRepository,
  type PrincipalId,
  type ThreadId,
  type ThreadPullLink,
} from "@kraka/protocol";
import { PublicationBookSchema, type PublicationBook } from "./forge";
import { ForgeRateLimitSchema, PullVerificationScheduleSchema } from "./forge-recovery";
import type { PullVerificationSchedule } from "./forge-recovery";

/** Created by the rollback feature, which reads the books and the step history for a round's effects. */
export const publicationTables = `
CREATE TABLE IF NOT EXISTS publication_books (operation TEXT PRIMARY KEY, book TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS publication_step_history (environment TEXT NOT NULL, thread TEXT NOT NULL, round TEXT NOT NULL, operation TEXT NOT NULL, attempt TEXT NOT NULL, step TEXT NOT NULL, proof TEXT NOT NULL, PRIMARY KEY(operation,attempt,step));
CREATE INDEX IF NOT EXISTS publication_round ON publication_step_history(environment,thread,round);
CREATE TABLE IF NOT EXISTS publication_repository_readers (principal TEXT NOT NULL,project TEXT NOT NULL,repository TEXT NOT NULL,PRIMARY KEY(principal,project,repository));
`;
/** The book and its step history live in the tables the rollback reader already uses. */
export const forgePublicationTables = `
CREATE TABLE IF NOT EXISTS publication_state (operation TEXT PRIMARY KEY, thread TEXT NOT NULL, project TEXT NOT NULL, round TEXT NOT NULL, repository TEXT NOT NULL, target TEXT NOT NULL, account TEXT, revision INTEGER NOT NULL, unfinished INTEGER NOT NULL, changed TEXT NOT NULL, known_creation TEXT);
CREATE INDEX IF NOT EXISTS publication_thread ON publication_state(thread);
CREATE TABLE IF NOT EXISTS thread_pull_links (thread TEXT NOT NULL, host TEXT NOT NULL, repository TEXT NOT NULL, number INTEGER NOT NULL, position INTEGER NOT NULL, link TEXT NOT NULL, PRIMARY KEY(thread,host,repository,number));
CREATE INDEX IF NOT EXISTS pull_link_threads ON thread_pull_links(host,repository,number);
CREATE TABLE IF NOT EXISTS pull_verifications (operation TEXT PRIMARY KEY, schedule TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS forge_rate_limits (host TEXT NOT NULL, account TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY(host,account));
CREATE TABLE IF NOT EXISTS pull_edits (command TEXT PRIMARY KEY, owner TEXT NOT NULL, thread TEXT NOT NULL, host TEXT NOT NULL, repository TEXT NOT NULL, number INTEGER NOT NULL, edit TEXT NOT NULL);
`;

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
/** A number is trusted only when this attempt's own create reply named it. */
export const KnownCreationSchema = v.strictObject({
  commandId: CommandIdSchema,
  attemptId: AttemptIdSchema,
  number: positive,
  source: ForgeBranchSchema,
  target: ForgeBranchSchema,
  publicationHead: GitObjectIdSchema,
});
export type KnownCreation = v.InferOutput<typeof KnownCreationSchema>;
type Target = Extract<v.InferOutput<typeof WorkspaceTargetSchema>, { kind: "thread" }>;
export type PublicationRecord = {
  book: PublicationBook;
  revision: number;
  threadId: ThreadId;
  projectId: v.InferOutput<typeof ProjectIdSchema>;
  round: string;
  repository: ForgeRepository;
  target: Target;
  accountId: string | null;
  knownCreation: KnownCreation | null;
};
type Row = {
  book: string;
  revision: number;
  thread: string;
  project: string;
  round: string;
  repository: string;
  target: string;
  account: string | null;
  known_creation: string | null;
};
export function readPublication(db: Database, operation: string): PublicationRecord | null {
  const row = db
    .query<Row, [string]>(
      "SELECT b.book,s.revision,s.thread,s.project,s.round,s.repository,s.target,s.account,s.known_creation FROM publication_state s JOIN publication_books b ON b.operation=s.operation WHERE s.operation=?",
    )
    .get(operation);
  if (!row) return null;
  const target = v.parse(WorkspaceTargetSchema, JSON.parse(row.target));
  if (target.kind !== "thread") throw Error("Publication target must be a thread checkout");
  return {
    book: v.parse(PublicationBookSchema, JSON.parse(row.book)),
    revision: row.revision,
    threadId: v.parse(ThreadIdSchema, row.thread),
    projectId: v.parse(ProjectIdSchema, row.project),
    round: row.round,
    repository: v.parse(ForgeRepositorySchema, JSON.parse(row.repository)),
    target,
    accountId: row.account,
    knownCreation: row.known_creation
      ? v.parse(KnownCreationSchema, JSON.parse(row.known_creation))
      : null,
  };
}
/** A book another module wrote has no state row here and is never advanced by this service. */
export function publicationExists(db: Database, operation: string) {
  return !!db.query("SELECT 1 FROM publication_books WHERE operation=?").get(operation);
}
export function insertPublication(
  db: Database,
  record: Omit<PublicationRecord, "revision" | "accountId" | "knownCreation">,
  changed: string,
  unfinished: boolean,
) {
  const { book } = record;
  db.run("INSERT INTO publication_books(operation,book) VALUES(?,?)", [
    book.progress.commandId,
    JSON.stringify(book),
  ]);
  db.run(
    "INSERT INTO publication_state(operation,thread,project,round,repository,target,account,revision,unfinished,changed,known_creation) VALUES(?,?,?,?,?,?,NULL,1,?,?,NULL)",
    [
      book.progress.commandId,
      record.threadId,
      record.projectId,
      record.round,
      JSON.stringify(record.repository),
      JSON.stringify(record.target),
      Number(unfinished),
      changed,
    ],
  );
}
/** Saves the next book only over the revision it was derived from. */
export function advanceStoredPublication(
  db: Database,
  operation: string,
  revision: number,
  book: PublicationBook,
  changed: string,
  unfinished: boolean,
) {
  const moved = db
    .query(
      "UPDATE publication_state SET revision=revision+1,unfinished=?,changed=? WHERE operation=? AND revision=?",
    )
    .run(Number(unfinished), changed, operation, revision);
  if (moved.changes !== 1) return false;
  db.run("UPDATE publication_books SET book=? WHERE operation=?", [
    JSON.stringify(book),
    operation,
  ]);
  return true;
}
export function saveStepProof(
  db: Database,
  environment: string,
  record: Pick<PublicationRecord, "threadId" | "round">,
  operation: string,
  attemptId: AttemptId,
  proof: ForgeProof,
) {
  db.run(
    "INSERT OR REPLACE INTO publication_step_history(environment,thread,round,operation,attempt,step,proof) VALUES(?,?,?,?,?,?,?)",
    [
      environment,
      record.threadId,
      record.round,
      operation,
      attemptId,
      proof.step,
      JSON.stringify(proof),
    ],
  );
}
export function readStepAttempt(db: Database, operation: string, step: ForgeProof["step"]) {
  const row = db
    .query<{ attempt: string }, [string, string]>(
      "SELECT attempt FROM publication_step_history WHERE operation=? AND step=?",
    )
    .get(operation, step);
  return row ? v.parse(AttemptIdSchema, row.attempt) : null;
}
export function grantRepositoryReader(
  db: Database,
  principal: PrincipalId,
  project: string,
  repository: ForgeRepository,
) {
  db.run("INSERT OR IGNORE INTO publication_repository_readers VALUES(?,?,?)", [
    principal,
    project,
    JSON.stringify(repository),
  ]);
}
export function readsRepository(
  db: Database,
  principal: PrincipalId,
  project: string,
  repository: ForgeRepository,
) {
  return !!db
    .query(
      "SELECT 1 FROM publication_repository_readers WHERE principal=? AND project=? AND repository=?",
    )
    .get(principal, project, JSON.stringify(repository));
}

type LinkInput = Omit<ThreadPullLink, "stackPosition">;
/** The first link for a thread and pull stays. A later proof for the same key reuses it. */
export function linkThreadPull(db: Database, input: LinkInput) {
  const { threadId, pull } = input;
  const key = [threadId, pull.repository.host, pull.repository.id, pull.number] as const;
  const existing = db
    .query<{ link: string }, [string, string, string, number]>(
      "SELECT link FROM thread_pull_links WHERE thread=? AND host=? AND repository=? AND number=?",
    )
    .get(...key);
  if (existing) return v.parse(ThreadPullLinkSchema, JSON.parse(existing.link));
  const last = db
    .query<{ position: number | null }, [string]>(
      "SELECT MAX(position) AS position FROM thread_pull_links WHERE thread=?",
    )
    .get(threadId);
  const link = v.parse(ThreadPullLinkSchema, {
    ...input,
    stackPosition: (last?.position ?? 0) + 1,
  });
  db.run(
    "INSERT INTO thread_pull_links(thread,host,repository,number,position,link) VALUES(?,?,?,?,?,?)",
    [...key, link.stackPosition, JSON.stringify(link)],
  );
  return link;
}
const links = (rows: { link: string }[]) =>
  rows.map((row) => v.parse(ThreadPullLinkSchema, JSON.parse(row.link)));
export function readThreadPullLinks(db: Database, threadId: string) {
  return links(
    db
      .query<{ link: string }, [string]>(
        "SELECT link FROM thread_pull_links WHERE thread=? ORDER BY position",
      )
      .all(threadId),
  );
}
/** Reads the same rows by host, permanent repository ID and number. */
export function readPullThreadLinks(db: Database, pull: ForgePull) {
  return links(
    db
      .query<{ link: string }, [string, string, number]>(
        "SELECT link FROM thread_pull_links WHERE host=? AND repository=? AND number=? ORDER BY thread",
      )
      .all(pull.repository.host, pull.repository.id, pull.number),
  );
}

export function readPullSchedule(db: Database, operation: string) {
  const row = db
    .query<{ schedule: string }, [string]>(
      "SELECT schedule FROM pull_verifications WHERE operation=?",
    )
    .get(operation);
  return row ? v.parse(PullVerificationScheduleSchema, JSON.parse(row.schedule)) : null;
}
export function savePullSchedule(db: Database, schedule: PullVerificationSchedule) {
  db.run(
    "INSERT INTO pull_verifications(operation,schedule) VALUES(?,?) ON CONFLICT(operation) DO UPDATE SET schedule=excluded.schedule",
    [schedule.commandId, JSON.stringify(v.parse(PullVerificationScheduleSchema, schedule))],
  );
}
export function dropPullSchedule(db: Database, operation: string) {
  db.run("DELETE FROM pull_verifications WHERE operation=?", [operation]);
}
export function scheduledPulls(db: Database) {
  return db
    .query<{ operation: string }, []>("SELECT operation FROM pull_verifications ORDER BY operation")
    .all()
    .map((row) => v.parse(CommandIdSchema, row.operation));
}
/** One record per host and account. Watchers read and extend the same deadline. */
export function readForgeRateLimit(db: Database, host: string, accountId: string) {
  const row = db
    .query<{ until: number }, [string, string]>(
      "SELECT until FROM forge_rate_limits WHERE host=? AND account=?",
    )
    .get(host, accountId);
  return row ? v.parse(ForgeRateLimitSchema, { host, accountId, until: row.until }) : null;
}
/** A later answer may extend the wait. It never shortens a deadline already saved. */
export function saveForgeRateLimit(
  db: Database,
  limit: v.InferOutput<typeof ForgeRateLimitSchema>,
) {
  const { host, accountId, until } = v.parse(ForgeRateLimitSchema, limit);
  db.run(
    "INSERT INTO forge_rate_limits(host,account,until) VALUES(?,?,?) ON CONFLICT(host,account) DO UPDATE SET until=MAX(until,excluded.until)",
    [host, accountId, until],
  );
}
