import { createHash } from "node:crypto";
import type {
  GitHubAccountContext,
  GitHubAccountRead,
  GitHubRequest,
  LocalActor,
} from "@kraka/environment";
import type { ForgeRepository, ProjectId } from "@kraka/protocol";

type User = { id: number; login: string };
export type FileScript = {
  filename: string;
  status: string;
  additions?: number | null;
  deletions?: number | null;
  patch?: string | null;
  previous_filename?: string;
};
export type ThreadScript = {
  id: string;
  path: string;
  line: number;
  side: "LEFT" | "RIGHT";
  resolved?: boolean;
  /** Oldest first. */
  comments: { id: string; body: string; author: User; at: string; replyTo?: string }[];
};
export type PullScript = {
  number: number;
  title: string;
  body?: string;
  state?: "open" | "closed";
  mergedAt?: string;
  locked?: boolean;
  user: User;
  reviewers?: number[];
  head: string;
  base: string;
  updatedAt?: string;
  commits?: { sha: string; message: string; name: string; date: string }[];
  comments?: { id: number; user: User; body: string; at: string }[];
  threads?: ThreadScript[];
  files?: FileScript[];
};
export type CheckScript = {
  runs?: object[];
  statuses?: object[];
  workflowRuns?: object[];
  suites?: object[];
};
type TreeEntry = { path: string; mode: string; type: string; sha: string; size?: number };
export type PeerObjects = {
  tree(sha: string): TreeEntry[] | null;
  blob(sha: string): Buffer | null;
};
type Call = { path: string; method: string };

export function blobId(bytes: Buffer) {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}
/** Scripted trees and blobs for tests that have no repository. Tree IDs are arbitrary. */
export function scriptedObjects() {
  const trees = new Map<string, TreeEntry[]>();
  const blobs = new Map<string, Buffer>();
  let next = 0;
  type Directory = { [name: string]: string | Directory };
  function write(directory: Directory): string {
    const sha = (++next).toString(16).padStart(40, "e");
    trees.set(
      sha,
      Object.entries(directory).map(([path, value]) => {
        if (typeof value !== "string")
          return { path, mode: "040000", type: "tree", sha: write(value) };
        const bytes = Buffer.from(value);
        const blob = blobId(bytes);
        blobs.set(blob, bytes);
        return { path, mode: "100644", type: "blob", sha: blob, size: bytes.length };
      }),
    );
    return sha;
  }
  return {
    trees,
    blobs,
    /** Registers the files of one commit under that commit's ID. */
    commit(sha: string, files: Directory) {
      const root = trees.get(write(files));
      if (root) trees.set(sha, root);
    },
    tree: (sha: string) => trees.get(sha) ?? null,
    blob: (sha: string) => blobs.get(sha) ?? null,
  } satisfies PeerObjects & Record<string, unknown>;
}

/** A scripted GitHub that answers the pull request reads for one repository. */
export function pullPeer({
  owner,
  name,
  id,
  objects,
  push = true,
  pageSize = {},
}: {
  owner: string;
  name: string;
  id: number;
  objects: PeerObjects;
  push?: boolean;
  pageSize?: {
    list?: number;
    files?: number;
    comments?: number;
    threads?: number;
    replies?: number;
  };
}) {
  const pulls = new Map<number, PullScript>();
  const checks = new Map<string, CheckScript>();
  const holds: {
    match: (call: Call) => boolean;
    reached: ReturnType<typeof Promise.withResolvers<{ path: string; head: string | null }>>;
    released: ReturnType<typeof Promise.withResolvers<void>>;
  }[] = [];
  const root = `/repos/${owner}/${name}`;
  const repo = { id };
  function body(pull: PullScript) {
    return {
      number: pull.number,
      html_url: `https://example.invalid/${owner}/${name}/pull/${pull.number}`,
      title: pull.title,
      body: pull.body ?? null,
      state: pull.state ?? "open",
      draft: false,
      locked: pull.locked ?? false,
      merged_at: pull.mergedAt ?? null,
      user: pull.user,
      head: { ref: `feature-${pull.number}`, sha: pull.head, repo },
      base: { ref: "main", sha: pull.base, repo },
      updated_at: pull.updatedAt ?? "2026-01-02T03:04:05Z",
      requested_reviewers: (pull.reviewers ?? []).map((reviewer) => ({ id: reviewer })),
      commits: pull.commits?.length ?? 0,
      comments: pull.comments?.length ?? 0,
      review_comments: (pull.threads ?? []).reduce((n, t) => n + t.comments.length, 0),
      changed_files: pull.files?.length ?? 0,
      additions: 1,
      deletions: 0,
    };
  }
  function paged(
    url: URL,
    rows: readonly unknown[],
    size: number,
    wrap?: (rows: unknown[]) => object,
  ) {
    const page = Number(url.searchParams.get("page") ?? "1");
    const slice = rows.slice((page - 1) * size, page * size);
    const next = new URL(url);
    next.searchParams.set("page", String(page + 1));
    const more = page * size < rows.length;
    return Response.json(
      wrap ? wrap(slice) : slice,
      more ? { headers: { Link: `<${next.pathname + next.search}>; rel="next"` } } : {},
    );
  }
  function thread(script: ThreadScript, before: number) {
    const size = pageSize.replies ?? 2;
    const start = Math.max(0, before - size);
    return {
      id: script.id,
      isResolved: script.resolved ?? false,
      isOutdated: false,
      path: script.path,
      line: script.line,
      diffSide: script.side,
      comments: {
        pageInfo: { hasPreviousPage: start > 0, startCursor: start > 0 ? "c" + start : null },
        nodes: script.comments.slice(start, before).map((comment) => ({
          id: comment.id,
          body: comment.body,
          createdAt: comment.at,
          updatedAt: comment.at,
          author: { login: comment.author.login, databaseId: comment.author.id },
          replyTo: comment.replyTo ? { id: comment.replyTo } : null,
        })),
      },
    };
  }
  function graphql(request: unknown) {
    const { query, variables } = request as {
      query: string;
      variables: { number?: number; after?: string | null; id?: string; before?: string | null };
    };
    const revision = (pull: PullScript) => ({
      number: pull.number,
      headRefOid: pull.head,
      baseRefOid: pull.base,
    });
    if (query.includes("reviewThreads(")) {
      const pull = pulls.get(variables.number ?? 0);
      if (!pull) return Response.json({ data: null, errors: [{ type: "NOT_FOUND" }] });
      const size = pageSize.threads ?? 20;
      const start = variables.after ? Number(variables.after.slice(1)) : 0;
      const all = pull.threads ?? [];
      const end = Math.min(all.length, start + size);
      return Response.json({
        data: {
          repository: {
            databaseId: id,
            pullRequest: {
              ...revision(pull),
              reviewThreads: {
                pageInfo: { hasNextPage: end < all.length, endCursor: "t" + end },
                nodes: all
                  .slice(start, end)
                  .map((script) => thread(script, script.comments.length)),
              },
            },
          },
        },
      });
    }
    for (const pull of pulls.values())
      for (const script of pull.threads ?? [])
        if (script.id === variables.id)
          return Response.json({
            data: {
              node: {
                ...thread(
                  script,
                  variables.before ? Number(variables.before.slice(1)) : script.comments.length,
                ),
                pullRequest: { ...revision(pull), repository: { databaseId: id } },
              },
            },
          });
    return Response.json({ data: { node: null } });
  }
  function answer(call: Call, request: unknown): Response | undefined {
    const url = new URL(call.path, "https://peer.invalid");
    const path = url.pathname;
    if (path === "/graphql" && call.method === "POST") return graphql(request);
    if (call.method !== "GET") return;
    if (path === root) return Response.json({ id, permissions: { push } });
    if (!path.startsWith(root + "/")) return;
    const [kind, first, second, third] = path.slice(root.length + 1).split("/");
    if (kind === "pulls" && !first) {
      const open = [...pulls.values()]
        .filter((pull) => (pull.state ?? "open") === "open" && !pull.mergedAt)
        .map(body)
        .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
      return paged(url, open, pageSize.list ?? 50);
    }
    const pull = pulls.get(Number(kind === "pulls" || kind === "issues" ? first : 0));
    if (kind === "pulls" && pull) {
      if (!second) return Response.json(body(pull));
      if (second === "files") return paged(url, pull.files ?? [], pageSize.files ?? 50);
      if (second === "commits")
        return paged(
          url,
          (pull.commits ?? []).map((commit) => ({
            sha: commit.sha,
            commit: { message: commit.message, author: { name: commit.name, date: commit.date } },
            author: null,
          })),
          100,
        );
    }
    if (kind === "issues" && pull && second === "comments")
      return paged(
        url,
        (pull.comments ?? []).map((comment) => ({
          id: comment.id,
          user: comment.user,
          body: comment.body,
          created_at: comment.at,
          updated_at: comment.at,
        })),
        pageSize.comments ?? 30,
      );
    if (kind === "commits" && first) {
      const script = checks.get(first) ?? {};
      const listed = (key: string, rows: object[] = []) =>
        paged(url, rows, 100, (page) => ({ total_count: rows.length, [key]: page }));
      if (second === "check-runs") return listed("check_runs", script.runs);
      if (second === "status") return listed("statuses", script.statuses);
      if (second === "check-suites") return listed("check_suites", script.suites);
    }
    if (kind === "actions" && first === "runs") {
      const rows = checks.get(url.searchParams.get("head_sha") ?? "")?.workflowRuns ?? [];
      return paged(url, rows, 100, (page) => ({ total_count: rows.length, workflow_runs: page }));
    }
    if (kind === "git" && first === "trees" && second && !third) {
      const tree = objects.tree(second);
      return tree ? Response.json({ sha: second, tree, truncated: false }) : undefined;
    }
    if (kind === "git" && first === "blobs" && second) {
      const blob = objects.blob(second);
      return blob
        ? Response.json({
            sha: second,
            size: blob.length,
            encoding: "base64",
            content: blob.toString("base64").replace(/(.{60})/g, "$1\n"),
          })
        : undefined;
    }
  }
  return {
    pulls,
    checks,
    /**
     * Holds the next matching request. `reached` settles with the head the pull request had
     * when the request arrived. The answer is computed only after `release`.
     */
    hold(match: (call: Call) => boolean) {
      const hold = {
        match,
        reached: Promise.withResolvers<{ path: string; head: string | null }>(),
        released: Promise.withResolvers<void>(),
      };
      holds.push(hold);
      return { reached: hold.reached.promise, release: () => hold.released.resolve() };
    },
    /** Releases every held request so the peer can drain. */
    drain() {
      for (const hold of holds.splice(0)) hold.released.resolve();
    },
    async routes(call: Call, request: unknown): Promise<Response | undefined> {
      const index = holds.findIndex((hold) => hold.match(call));
      const [hold] = index < 0 ? [] : holds.splice(index, 1);
      if (hold) {
        const number = Number(/\/pulls\/(\d+)/.exec(call.path)?.[1] ?? 0);
        hold.reached.resolve({ path: call.path, head: pulls.get(number)?.head ?? null });
        await hold.released.promise;
      }
      return answer(call, request);
    },
  };
}
export type PullPeer = ReturnType<typeof pullPeer>;

/** Stands in for the account service in tests without HTTPS. Every request is recorded in `calls`. */
export function peerAccounts(
  peer: PullPeer,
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
    const response = await peer.routes(call, input.body ?? null);
    if (!response) return { kind: "failed", reason: "notVisible" };
    const next = /<([^<>]+)>\s*;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1];
    return { kind: "ok", status: response.status, body: await response.json(), next: next ?? null };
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
