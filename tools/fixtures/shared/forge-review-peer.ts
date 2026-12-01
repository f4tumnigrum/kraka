import type {
  GitHubAccountContext,
  GitHubAccountRead,
  GitHubRequest,
  LocalActor,
} from "@kraka/environment";
import type { ForgeRepository, ProjectId } from "@kraka/protocol";
import type { PullPeer, PullScript } from "./forge-pull-peer";

type User = { id: number; login: string };
type Call = { path: string; method: string };
type Anchor = { path: string; side: "LEFT" | "RIGHT"; line: number };
/** One change the peer applied, with the pull request head it had at that moment. */
export type Mutation = { pull: number; id: string } & (
  | { kind: "comment" | "edit"; commit: string }
  | { kind: "reply" | "resolve" | "reopen"; commit: string; discussion: string }
  | { kind: "review"; commit: string; decision: string; anchors: Anchor[] }
);
type ReviewScript = {
  id: number;
  pull: number;
  user: User;
  body: string;
  state: string;
  commit: string;
  comments: (Anchor & { id: number; body: string })[];
};
const states: Record<string, string> = {
  APPROVE: "APPROVED",
  COMMENT: "COMMENTED",
  REQUEST_CHANGES: "CHANGES_REQUESTED",
};
/** Marks a response whose body is cut after the change was applied. */
export const cutHeader = "x-fixture-cut";

/**
 * Adds the review writes to a scripted pull request peer. Every write changes the same scripts the
 * reads answer from, so a read afterwards shows what a write did.
 */
export function reviewPeer(
  peer: PullPeer,
  { owner, name, account }: { owner: string; name: string; account: User },
) {
  const root = `/repos/${owner}/${name}`;
  const mutations: Mutation[] = [];
  const reviews: ReviewScript[] = [];
  const cuts: {
    match: (call: Call) => boolean;
    conceal: boolean;
    applied: ReturnType<typeof Promise.withResolvers<Mutation>>;
  }[] = [];
  const concealed = new Map<number, { pull: PullScript; comment: Comment }>();
  const hiddenReviews = new Set<number>();
  let next = 9000;
  type Comment = NonNullable<PullScript["comments"]>[number];
  const now = () => new Date().toISOString();
  const refuse = (status: number, message: string) => Response.json({ message }, { status });
  function comment(id: number) {
    for (const pull of peer.pulls.values()) {
      const found = pull.comments?.find((row) => row.id === id);
      if (found) return { pull, comment: found };
    }
    return null;
  }
  const issueComment = (pull: PullScript, row: Comment) => ({
    id: row.id,
    user: row.user,
    body: row.body,
    created_at: row.at,
    updated_at: row.at,
    issue_url: `https://example.invalid${root}/issues/${pull.number}`,
  });
  function discussion(id: unknown) {
    for (const pull of peer.pulls.values()) {
      const thread = pull.threads?.find((row) => row.id === id);
      if (thread) return { pull, thread };
    }
    return null;
  }
  const review = (row: ReviewScript) => ({
    id: row.id,
    user: row.user,
    body: row.body,
    state: row.state,
    commit_id: row.commit,
  });
  function graphql(request: unknown): Response | undefined {
    const { query, variables } = request as {
      query: string;
      variables: { thread?: string; body?: string };
    };
    const missing = (field: string) =>
      Response.json({ data: { [field]: null }, errors: [{ type: "NOT_FOUND" }] });
    if (query.includes("addPullRequestReviewThreadReply")) {
      const found = discussion(variables.thread);
      if (!found) return missing("addPullRequestReviewThreadReply");
      const id = "PRRC_" + ++next;
      const [first] = found.thread.comments;
      found.thread.comments.push({
        id,
        body: variables.body ?? "",
        author: account,
        at: now(),
        ...(first ? { replyTo: first.id } : {}),
      });
      mutations.push({
        kind: "reply",
        pull: found.pull.number,
        commit: found.pull.head,
        id,
        discussion: found.thread.id,
      });
      return Response.json({ data: { addPullRequestReviewThreadReply: { comment: { id } } } });
    }
    const field = query.includes("unresolveReviewThread(")
      ? "unresolveReviewThread"
      : query.includes("resolveReviewThread(")
        ? "resolveReviewThread"
        : null;
    if (!field) return;
    const found = discussion(variables.thread);
    if (!found) return missing(field);
    const resolved = field === "resolveReviewThread";
    found.thread.resolved = resolved;
    mutations.push({
      kind: resolved ? "resolve" : "reopen",
      pull: found.pull.number,
      commit: found.pull.head,
      id: found.thread.id,
      discussion: found.thread.id,
    });
    return Response.json({
      data: { [field]: { thread: { id: found.thread.id, isResolved: resolved } } },
    });
  }
  function answer(call: Call, request: unknown): Response | undefined {
    const url = new URL(call.path, "https://peer.invalid");
    if (url.pathname === "/graphql" && call.method === "POST") return graphql(request);
    if (!url.pathname.startsWith(root + "/")) return;
    const [kind, first, second, third, fourth] = url.pathname.slice(root.length + 1).split("/");
    const body = (request ?? {}) as Record<string, unknown>;
    if (kind === "issues" && first === "comments" && second) {
      const found = comment(Number(second));
      if (call.method === "GET")
        return found ? Response.json(issueComment(found.pull, found.comment)) : undefined;
      if (call.method !== "PATCH") return;
      if (!found) return refuse(404, "Not Found");
      if (found.comment.user.id !== account.id) return refuse(403, "Must be the author");
      found.comment.body = String(body.body ?? "");
      mutations.push({
        kind: "edit",
        pull: found.pull.number,
        commit: found.pull.head,
        id: String(found.comment.id),
      });
      return Response.json(issueComment(found.pull, found.comment));
    }
    const pull = peer.pulls.get(Number(kind === "issues" || kind === "pulls" ? first : 0));
    if (kind === "issues" && second === "comments" && call.method === "POST") {
      if (!pull) return refuse(404, "Not Found");
      const row = { id: ++next, user: account, body: String(body.body ?? ""), at: now() };
      pull.comments = [...(pull.comments ?? []), row];
      mutations.push({ kind: "comment", pull: pull.number, commit: pull.head, id: String(row.id) });
      return Response.json(issueComment(pull, row), { status: 201 });
    }
    if (kind !== "pulls" || second !== "reviews" || !pull) return;
    const visible = reviews.filter((row) => row.pull === pull.number && !hiddenReviews.has(row.id));
    if (call.method === "GET" && !third) return Response.json(visible.map(review));
    if (call.method === "GET") {
      const found = visible.find((row) => row.id === Number(third));
      if (!found) return;
      if (!fourth) return Response.json(review(found));
      if (fourth !== "comments") return;
      return Response.json(
        found.comments.map((row) => ({
          id: row.id,
          path: row.path,
          body: row.body,
          side: row.side,
          line: row.line,
          original_line: row.line,
          commit_id: found.commit,
          original_commit_id: found.commit,
        })),
      );
    }
    if (call.method !== "POST" || third) return;
    const state = states[String(body.event)];
    const comments = (body.comments ?? []) as (Anchor & { body: string })[];
    if (!state) return refuse(422, "Unprocessable event");
    if (comments.some((row) => !pull.files?.some((file) => file.filename === row.path)))
      return refuse(422, "Path could not be resolved");
    const created: ReviewScript = {
      id: ++next,
      pull: pull.number,
      user: account,
      body: String(body.body ?? ""),
      state,
      commit: String(body.commit_id),
      comments: comments.map((row) => ({ ...row, id: ++next })),
    };
    reviews.push(created);
    // Each inline comment opens a discussion, which the pull request reads then list.
    pull.threads = [
      ...(pull.threads ?? []),
      ...created.comments.map((row) => ({
        id: "PRRT_" + row.id,
        path: row.path,
        line: row.line,
        side: row.side,
        comments: [{ id: "PRRC_" + row.id, body: row.body, author: account, at: now() }],
      })),
    ];
    mutations.push({
      kind: "review",
      pull: pull.number,
      commit: created.commit,
      id: String(created.id),
      decision: state,
      anchors: created.comments.map(({ path, side, line }) => ({ path, side, line })),
    });
    return Response.json(review(created));
  }
  return {
    mutations,
    reviews,
    /**
     * Applies the next matching write, then cuts its response short, so no part of the answer is usable.
     * With `conceal` the new object is withheld from reads from the moment it exists.
     * `applied` settles with what the peer recorded.
     */
    cut(match: (call: Call) => boolean, { conceal = false } = {}) {
      const applied = Promise.withResolvers<Mutation>();
      cuts.push({ match, conceal, applied });
      return { applied: applied.promise };
    },
    /** Takes one applied top-level comment out of every read until it is revealed. */
    conceal(id: string) {
      const found = comment(Number(id));
      if (!found) throw Error("No comment " + id);
      found.pull.comments = (found.pull.comments ?? []).filter((row) => row !== found.comment);
      concealed.set(found.comment.id, found);
    },
    concealReview: (id: string) => hiddenReviews.add(Number(id)),
    reveal(id: string) {
      const found = concealed.get(Number(id));
      if (found) found.pull.comments = [...(found.pull.comments ?? []), found.comment];
      concealed.delete(Number(id));
      hiddenReviews.delete(Number(id));
    },
    async routes(call: Call, request: unknown): Promise<Response | undefined> {
      const index = call.method === "GET" ? -1 : cuts.findIndex((cut) => cut.match(call));
      const before = mutations.length;
      const response = answer(call, request) ?? (await peer.routes(call, request));
      const [cut] = index < 0 ? [] : cuts.splice(index, 1);
      const mutation = mutations[before];
      if (!cut || !response) return response;
      if (!mutation) {
        cut.applied.reject(Error("The matched write changed nothing"));
        return response;
      }
      if (cut.conceal && mutation.kind === "comment") this.conceal(mutation.id);
      if (cut.conceal && mutation.kind === "review") hiddenReviews.add(Number(mutation.id));
      cut.applied.resolve(mutation);
      // The status line arrives. The body stops before it is a readable answer.
      return new Response('{"id":', { status: response.status, headers: { [cutHeader]: "1" } });
    },
  };
}
export type ReviewPeer = ReturnType<typeof reviewPeer>;

/**
 * Stands in for the account service in tests without HTTPS. Statuses are classified the way the
 * HTTPS client does, and a cut response is a failure that carries no status.
 */
export function reviewAccounts(
  routes: (call: Call, request: unknown) => Promise<Response | undefined>,
  remote: GitHubAccountContext["remote"],
  repository: ForgeRepository,
  account: { id: string; login: string },
) {
  const calls: string[] = [];
  const state = { account, repository };
  const request: GitHubRequest = async (input) => {
    const call = {
      path: input.graphql ? "/graphql" : input.path,
      method: input.graphql ? "POST" : (input.method ?? "GET"),
    };
    calls.push(call.method + " " + call.path);
    const response = await routes(call, input.body ?? null);
    if (!response) return { kind: "failed", reason: "notVisible", status: 404 };
    if (response.headers.has(cutHeader)) return { kind: "failed", reason: "unreachable" };
    const { status } = response;
    if (status === 401) return { kind: "failed", reason: "loginExpired", status };
    if (status === 403) return { kind: "failed", reason: "forbidden", status };
    if (status === 404) return { kind: "failed", reason: "notVisible", status };
    if (status >= 500) return { kind: "failed", reason: "unreachable", status };
    if (status < 200 || status >= 300)
      return { kind: "failed", reason: "unexpectedResponse", status };
    const next = /<([^<>]+)>\s*;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1];
    return { kind: "ok", status, body: await response.json(), next: next ?? null };
  };
  return {
    calls,
    state,
    async withGitHubAccount<T>(
      scope: { actor: LocalActor; projectId: ProjectId; repository?: ForgeRepository },
      read: (context: GitHubAccountContext) => Promise<T>,
    ): Promise<GitHubAccountRead<T>> {
      if (!scope.actor.allows("thread.view", { kind: "project", projectId: scope.projectId }))
        return { kind: "notFound" };
      const now = state.repository;
      if (
        scope.repository &&
        (scope.repository.host !== now.host || scope.repository.id !== now.id)
      )
        return { kind: "repositoryChanged", repository: now };
      return {
        kind: "completed",
        value: await read({
          accountId: state.account.id,
          login: state.account.login,
          repository: now,
          remote,
          push: true,
          request,
        }),
      };
    },
  };
}
