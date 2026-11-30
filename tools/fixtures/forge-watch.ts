import { join } from "node:path";
import * as v from "valibot";
import {
  MessageSchema,
  type AttemptId,
  type CommandId,
  type CommandReceipt,
  type ForgePull,
  type RequestResult,
  type ThreadId,
} from "@kraka/protocol";
import { readRound, watchWakes } from "@kraka/environment";
import {
  command,
  forgeHost,
  publicationScenario,
  repository,
  type PublicationScenario,
} from "./forge-publication";

/** Long enough for one scan on the slowest CI host. */
const waitMs = 120_000;
const iso = (at: number) => new Date(at).toISOString();
export const pullOf = (number: number): ForgePull => ({ repository, number });
type Pull = {
  number: number;
  state: "open" | "closed";
  merged: boolean;
  head: string;
  updated: number;
  mergeable: "clean" | "dirty";
};
type Run = {
  id: number;
  head: string;
  name: string;
  suite: number;
  attempt: number;
  status: "queued" | "in_progress" | "completed";
  conclusion: string | null;
  started: number;
  completed: number | null;
};
type Workflow = { id: number; head: string; suite: number; attempt: number; created: number };
type Comment = { id: number; login: string; user: number; body: string; at: number };
type Call = { path: string; method: string };

/** Synthetic GitHub pages for watched pull requests. Every row carries its own ID and time. */
export function watchHub() {
  const hub = {
    origin: "",
    pulls: new Map<number, Pull>(),
    runs: [] as Run[],
    workflows: [] as Workflow[],
    comments: new Map<number, Comment[]>(),
    timeline: new Map<number, object[]>(),
    /** A job's log text, or the status its download answers with. */
    logs: new Map<number, string | number>(),
    commentPage: 100,
    /** Attempts the platform no longer lists. */
    hiddenAttempts: new Set<number>(),
    /** This page of the conversation answers 403. */
    brokenCommentPage: null as number | null,
    hideConflictRecords: false,
    /** Requests whose path matches answer 429 with this reset time, in UTC milliseconds. */
    limited: null as { path: RegExp; reset: number } | null,
    pull(number: number, head: string, at: number) {
      const pull: Pull = {
        number,
        state: "open",
        merged: false,
        head,
        updated: at,
        mergeable: "clean",
      };
      hub.pulls.set(number, pull);
      return pull;
    },
    comment(number: number, comment: Comment) {
      hub.comments.set(number, [...(hub.comments.get(number) ?? []), comment]);
      const pull = hub.pulls.get(number);
      if (pull) pull.updated = comment.at;
    },
    /** The platform's own dated record of the pull request entering or leaving a conflict. */
    conflict(number: number, id: number, at: number, state: "dirty" | "clean") {
      hub.timeline.set(number, [
        ...(hub.timeline.get(number) ?? []),
        { event: "mergeable_state_changed", id, created_at: iso(at), mergeable_state: state },
      ]);
      const pull = hub.pulls.get(number);
      if (pull) Object.assign(pull, { mergeable: state, updated: at });
    },
    routes(call: Call): Response | undefined {
      if (hub.limited?.path.test(call.path))
        return Response.json(
          { message: "API rate limit exceeded" },
          {
            status: 429,
            headers: {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": String(hub.limited.reset / 1000),
            },
          },
        );
      const url = new URL(call.path, "https://peer.invalid");
      const base = "/repos/team/widget/";
      if (!url.pathname.startsWith(base) || call.method !== "GET") return undefined;
      const rest = url.pathname.slice(base.length);
      const one = /^pulls\/(\d+)$/.exec(rest);
      if (one) {
        const pull = hub.pulls.get(Number(one[1]));
        if (!pull) return undefined;
        const repo = { id: Number(repository.id) };
        return Response.json({
          number: pull.number,
          html_url: `https://${forgeHost}/team/widget/pull/${pull.number}`,
          title: "Watched change " + pull.number,
          body: "",
          state: pull.state,
          merged_at: pull.merged ? iso(pull.updated) : null,
          user: { id: 10, login: "alice" },
          head: { ref: "feature-" + pull.number, sha: pull.head, repo },
          base: { ref: "main", sha: "b".repeat(40), repo },
          updated_at: iso(pull.updated),
          mergeable_state: pull.mergeable,
        });
      }
      const listed = (run: Run) => !hub.hiddenAttempts.has(run.attempt);
      const checks = /^commits\/([0-9a-f]{40})\/check-runs$/.exec(rest);
      if (checks) {
        const rows = hub.runs.filter((run) => run.head === checks[1] && listed(run));
        return Response.json({
          total_count: rows.length,
          check_runs: rows.map((run) => ({
            id: run.id,
            name: run.name,
            status: run.status,
            conclusion: run.conclusion,
            html_url: null,
            started_at: iso(run.started),
            completed_at: run.completed === null ? null : iso(run.completed),
            check_suite: { id: run.suite },
          })),
        });
      }
      if (/^commits\/[0-9a-f]{40}\/statuses$/.test(rest)) return Response.json([]);
      if (rest === "actions/runs") {
        const rows = hub.workflows.filter((w) => w.head === url.searchParams.get("head_sha"));
        return Response.json({
          total_count: rows.length,
          workflow_runs: rows.map((w) => ({
            id: w.id,
            name: "ci",
            run_attempt: w.attempt,
            status: "completed",
            conclusion: null,
            check_suite_id: w.suite,
            created_at: iso(w.created),
            updated_at: iso(w.created),
          })),
        });
      }
      const jobs = /^actions\/runs\/(\d+)\/jobs$/.exec(rest);
      if (jobs) {
        const workflow = hub.workflows.find((w) => w.id === Number(jobs[1]));
        const rows = hub.runs.filter((run) => run.suite === workflow?.suite && listed(run));
        return Response.json({
          total_count: rows.length,
          jobs: rows.map((run) => ({
            id: run.id,
            run_attempt: run.attempt,
            started_at: iso(run.started),
          })),
        });
      }
      const log = /^actions\/jobs\/(\d+)\/logs$/.exec(rest);
      if (log) {
        const text = hub.logs.get(Number(log[1]));
        return typeof text === "string"
          ? new Response(text, { headers: { "content-type": "text/plain" } })
          : new Response("{}", { status: text ?? 404 });
      }
      const timeline = /^issues\/(\d+)\/timeline$/.exec(rest);
      if (timeline)
        return Response.json(
          (hub.timeline.get(Number(timeline[1])) ?? []).filter(
            (row) =>
              !hub.hideConflictRecords ||
              !("event" in row && row.event === "mergeable_state_changed"),
          ),
        );
      if (/^pulls\/\d+\/comments$/.test(rest)) return Response.json([]);
      const comments = /^issues\/(\d+)\/comments$/.exec(rest);
      if (comments) {
        const since = Date.parse(url.searchParams.get("since") ?? iso(0));
        const page = Number(url.searchParams.get("page") ?? "1");
        if (page === hub.brokenCommentPage) return new Response("{}", { status: 403 });
        const rows = (hub.comments.get(Number(comments[1])) ?? []).filter((c) => c.at >= since);
        const from = (page - 1) * hub.commentPage;
        const headers = new Headers();
        if (from + hub.commentPage < rows.length) {
          const next = new URL(call.path, hub.origin);
          next.searchParams.set("page", String(page + 1));
          headers.set("link", `<${next.href}>; rel="next"`);
        }
        return Response.json(
          rows.slice(from, from + hub.commentPage).map((c) => ({
            id: c.id,
            user: { id: c.user, login: c.login },
            body: c.body,
            created_at: iso(c.at),
            updated_at: iso(c.at),
          })),
          { headers },
        );
      }
      return undefined;
    },
  };
  return hub;
}
type Kind = RequestResult["kind"];
function result<K extends Kind>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt).slice(0, 400)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}
function open(publication: PublicationScenario, hub: ReturnType<typeof watchHub>) {
  const { tool, github } = publication;
  hub.origin = github.origins.get(forgeHost) ?? "";
  const control = async (action: string, fields: object = {}) =>
    Number(await tool.control(action, fields));
  return {
    ...publication,
    hub,
    result,
    now: () => control("now"),
    /** Moves the clock and lets both readers plan against it. Resolves once they have decided. */
    advance: (by: number) => control("advanceClock", { by }),
    setClock: (at: number) => control("setClock", { at }),
    poll: () => control("poll"),
    /** One call through the thread's own executor tool. */
    async tool_<K extends Kind>(
      attempt: AttemptId,
      name: string,
      payload: unknown,
      kind: K,
      id: CommandId = command(),
    ) {
      return result(await tool.callTool(attempt, name, payload, id), kind);
    },
    /** The writer finished its transaction for this generation, or discarded the read. */
    committed(generation: CommandId, since = 0, kind = "committed") {
      return tool.log.until(
        (item) => item.event === "watchCommitted" && item.id === generation && item.kind === kind,
        since,
        waitMs,
        `the watch writer to report ${kind}`,
      );
    },
    decided(generation: CommandId, kind: string, since = 0) {
      return tool.log.until(
        (item) => item.event === "watchDecision" && item.id === generation && item.kind === kind,
        since,
        waitMs,
        `the watch scheduler to decide ${kind}`,
      );
    },
    /** Starts a watch through the tool and waits for its baseline and first read. */
    async watch(attempt: AttemptId, threadId: ThreadId, number: number) {
      const generation = command();
      const since = tool.log.items.length;
      const { view } = result(
        await tool.callTool(attempt, "forge.watch", { threadId, pull: pullOf(number) }, generation),
        "forgeWatch",
      );
      await tool.log.until(
        (item) => item.event === "watchBaseline" && item.id === generation,
        since,
        waitMs,
        "the committed watch baseline",
      );
      return { generation, view, since, watch: view.watch };
    },
    /**
     * Kills the daemon and starts it again. The new writer's clock is then set to this instant
     * and both readers plan against it once.
     */
    async restart(at: number) {
      const since = tool.log.items.length;
      await tool.restart(false);
      await control("setClock", { at });
      await control("poll");
      return since;
    },
    /** Platform requests the fixture answered since this ledger position. */
    api(since: number) {
      return github.ledger.slice(since).flatMap((call) => (call.kind === "api" ? [call] : []));
    },
    message(id: string) {
      return tool.read((db) => {
        const row = db
          .query<{ data: string }, [string]>("SELECT data FROM messages WHERE id=?")
          .get(id);
        if (!row) throw Error("Missing wake message");
        return v.parse(MessageSchema, JSON.parse(row.data));
      });
    },
    /** A round as stored, with the queue source it recovers under. */
    round(id: string) {
      return tool.read((db) => {
        const round = readRound(db, id);
        const row = db
          .query<{ source: string }, [string]>("SELECT source FROM rounds WHERE id=?")
          .get(id);
        if (!round || !row) throw Error("Missing round");
        return { ...round, source: row.source };
      });
    },
    rounds(threadId: ThreadId) {
      return tool.read((db) =>
        db
          .query<{ id: string }, [string]>(
            "SELECT id FROM rounds WHERE json_extract(data,'$.threadId')=? ORDER BY rowid",
          )
          .all(threadId)
          .map((row) => row.id),
      );
    },
    /** Every wake any generation committed for this thread. */
    wakes(threadId: ThreadId) {
      return tool.read((db) =>
        db
          .query<{ id: number }, [string]>(
            "SELECT id FROM forge_watches WHERE thread=? ORDER BY id",
          )
          .all(threadId)
          .flatMap((row) => watchWakes(db, row.id)),
      );
    },
  };
}
export type WatchScenario = ReturnType<typeof open>;
/** A paired daemon with a signed tool client and synthetic pull request pages, for one case. */
export async function watchScenario(run: (f: WatchScenario) => Promise<void>) {
  const hub = watchHub();
  await publicationScenario((publication) => run(open(publication, hub)), {
    routes: (call) => hub.routes(call),
    writer: join(import.meta.dir, "forge-watch-writer.ts"),
  });
}
