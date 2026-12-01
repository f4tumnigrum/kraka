import type { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  ThreadIssueLinkSchema,
  type ForgeIssueKey,
  type ForgeIssueWriteRefusal,
  type ForgeRepository,
  type ForgeRepositoryRole,
  type ProjectId,
  type ThreadId,
  type ThreadIssueLink,
} from "@kraka/protocol";
import type { LocalActor } from "../store/command-receipts";
import { sameForgeRepository } from "./forge";

/** One row is the link in both directions. The index serves the lookup from the issue. */
export const issueLinkTables = `
CREATE TABLE IF NOT EXISTS thread_issue_links (thread TEXT NOT NULL, host TEXT NOT NULL, repository TEXT NOT NULL, number INTEGER NOT NULL, linked_at INTEGER NOT NULL, link TEXT NOT NULL, PRIMARY KEY(thread,host,repository,number));
CREATE INDEX IF NOT EXISTS issue_link_threads ON thread_issue_links(host,repository,number);
`;
type Row = { link: string };
const decode = (row: Row) => v.parse(ThreadIssueLinkSchema, JSON.parse(row.link));
const place = (issue: ForgeIssueKey) =>
  [issue.repository.host, issue.repository.id, issue.number] as const;

export function readThreadIssueLink(db: Database, threadId: ThreadId, issue: ForgeIssueKey) {
  const row = db
    .query<Row, [string, string, string, number]>(
      "SELECT link FROM thread_issue_links WHERE thread=? AND host=? AND repository=? AND number=?",
    )
    .get(threadId, ...place(issue));
  return row ? decode(row) : null;
}
/** Keeps the first link for a thread and issue. A repeat returns that row unchanged. */
export function linkThreadIssue(db: Database, link: ThreadIssueLink) {
  const existing = readThreadIssueLink(db, link.threadId, link.issue);
  if (existing) return existing;
  const saved = v.parse(ThreadIssueLinkSchema, link);
  db.query(
    "INSERT INTO thread_issue_links(thread,host,repository,number,linked_at,link) VALUES(?,?,?,?,?,?)",
  ).run(saved.threadId, ...place(saved.issue), saved.linkedAt, JSON.stringify(saved));
  return saved;
}
export function unlinkThreadIssue(db: Database, threadId: ThreadId, issue: ForgeIssueKey) {
  db.query(
    "DELETE FROM thread_issue_links WHERE thread=? AND host=? AND repository=? AND number=?",
  ).run(threadId, ...place(issue));
}
/** Oldest link first, so a page boundary stays put while newer links arrive. */
export function readThreadIssueLinks(db: Database, threadId: ThreadId) {
  return db
    .query<Row, [string]>(
      "SELECT link FROM thread_issue_links WHERE thread=? ORDER BY linked_at,host,repository,number",
    )
    .all(threadId)
    .map(decode);
}
export function readIssueThreadLinks(db: Database, issue: ForgeIssueKey) {
  return db
    .query<Row, [string, string, number]>(
      "SELECT link FROM thread_issue_links WHERE host=? AND repository=? AND number=? ORDER BY thread",
    )
    .all(...place(issue))
    .map(decode);
}

export type IssueWriteIntent = "comment" | "changeState" | "edit";
const roles = ["read", "triage", "write", "maintain", "admin"] as const;
const needed: Record<IssueWriteIntent, (typeof roles)[number]> = {
  comment: "read",
  changeState: "triage",
  edit: "write",
};
export type IssueWriteCheck = {
  actor: Pick<LocalActor, "allows">;
  projectId: ProjectId;
  /** The repository the project is bound to now. */
  bound: ForgeRepository;
  /** The repository the issue lives in. */
  target: ForgeRepository;
  /** What the current GitHub account may do in the bound repository. */
  role: ForgeRepositoryRole;
  intent: IssueWriteIntent;
};
/**
 * Whether a platform write to an issue may be sent for this project. The repository binding is checked
 * first: an issue in another repository is read-only whatever the account could do there.
 */
export function issueWriteEligibility(
  check: IssueWriteCheck,
): { kind: "eligible" } | { kind: "refused"; reason: ForgeIssueWriteRefusal } {
  const refused = (reason: ForgeIssueWriteRefusal) => ({ kind: "refused", reason }) as const;
  if (!sameForgeRepository(check.bound, check.target)) return refused("crossRepository");
  if (!check.actor.allows("thread.send", { kind: "project", projectId: check.projectId }))
    return refused("missingPermission");
  if (check.role === null || roles.indexOf(check.role) < roles.indexOf(needed[check.intent]))
    return refused("accountForbidden");
  return { kind: "eligible" };
}
/** Runs the platform write only for an eligible target. A refusal never reaches `dispatch`. */
export async function guardIssueWrite<T>(check: IssueWriteCheck, dispatch: () => Promise<T>) {
  const verdict = issueWriteEligibility(check);
  return verdict.kind === "eligible"
    ? ({ kind: "dispatched", value: await dispatch() } as const)
    : verdict;
}
