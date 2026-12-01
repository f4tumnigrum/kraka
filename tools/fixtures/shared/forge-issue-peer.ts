import type { GitHubRequest } from "@kraka/environment";

export type PeerPull = {
  repositoryId: number;
  repositoryName: string;
  number: number;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
};
export type PeerIssue = {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  reason?: string | null;
  author: string;
  assignees: string[];
  labels?: string[];
  comments?: { id: number; author: string; body: string }[];
  pullRequest?: true;
  closing?: PeerPull[];
  mentions?: (PeerPull & { willClose?: boolean })[];
};
export type PeerRepository = {
  id: number;
  owner: string;
  name: string;
  permissions?: Record<string, boolean>;
  issues: PeerIssue[];
  /** Answers issue reads for this repository with the given status instead. */
  failure?: number | null;
};
type Call = { host: string; path: string; method: string };
const day = Date.UTC(2026, 0, 1);
const stamp = (offset: number) => new Date(day + offset * 60_000).toISOString();

/**
 * A scripted GitHub for issue reads. It answers with its own small pages whatever page size is asked
 * for, and it never changes an issue: tests edit `repositories` directly.
 */
export function issuePeer(options: {
  host: string;
  origin: () => string;
  repositories: PeerRepository[];
  pageSize?: number;
}) {
  const { host, repositories } = options;
  const pageSize = options.pageSize ?? 1;
  const fullName = (repository: PeerRepository) => `${repository.owner}/${repository.name}`;
  const describe = (repository: PeerRepository) => ({
    id: repository.id,
    full_name: fullName(repository),
    ...(repository.permissions ? { permissions: repository.permissions } : {}),
  });
  const issue = (repository: PeerRepository, row: PeerIssue) => ({
    id: repository.id * 1000 + row.number,
    number: row.number,
    title: row.title,
    body: row.body,
    state: row.state,
    state_reason: row.reason ?? (row.state === "closed" ? "completed" : null),
    user: { login: row.author },
    assignees: row.assignees.map((login) => ({ login })),
    labels: (row.labels ?? []).map((name) => ({ name })),
    comments: row.comments?.length ?? 0,
    created_at: stamp(row.number),
    updated_at: stamp(100 - row.number),
    html_url: `https://${host}/${fullName(repository)}/issues/${row.number}`,
    repository_url: `${options.origin()}/repos/${fullName(repository)}`,
    ...(row.pullRequest ? { pull_request: {} } : {}),
  });
  function paged<T>(url: URL, rows: T[], wrap: (page: T[]) => unknown = (page) => page) {
    const number = Number(url.searchParams.get("page") ?? "1");
    const next = new URL(url.pathname + url.search, options.origin());
    next.searchParams.set("page", String(number + 1));
    return Response.json(wrap(rows.slice((number - 1) * pageSize, number * pageSize)), {
      headers: number * pageSize < rows.length ? { Link: `<${next.href}>; rel="next"` } : {},
    });
  }
  const failed = (repository: PeerRepository) =>
    repository.failure ? new Response(null, { status: repository.failure }) : null;
  const pull = (row: PeerPull) => ({
    number: row.number,
    title: row.title,
    state: row.state,
    url: `https://${host}/${row.repositoryName}/pull/${row.number}`,
    repository: { databaseId: row.repositoryId, nameWithOwner: row.repositoryName },
  });

  function routes(call: Call, requestBody: unknown): Response | undefined {
    if (call.host !== host) return undefined;
    const url = new URL(call.path, "https://" + host);
    const parts = url.pathname.split("/").filter(Boolean);
    if (call.method === "POST" && url.pathname === "/graphql") {
      const { variables } = requestBody as {
        variables: { owner: string; name: string; number: number };
      };
      const repository = repositories.find(
        (r) => r.owner === variables.owner && r.name === variables.name,
      );
      const row = repository?.issues.find((i) => i.number === variables.number);
      if (!repository || !row) return Response.json({ data: { repository: null } });
      return (
        failed(repository) ??
        Response.json({
          data: {
            repository: {
              databaseId: repository.id,
              issue: {
                closedByPullRequestsReferences: {
                  nodes: (row.closing ?? []).map(pull),
                  pageInfo: { hasNextPage: false },
                },
                timelineItems: {
                  nodes: (row.mentions ?? []).map((mention) => ({
                    willCloseTarget: mention.willClose ?? false,
                    source: pull(mention),
                  })),
                  pageInfo: { hasNextPage: false },
                },
              },
            },
          },
        })
      );
    }
    if (call.method !== "GET") return new Response(null, { status: 405 });
    if (parts[0] === "repos" && parts.length === 3) {
      const repository = repositories.find((r) => r.owner === parts[1] && r.name === parts[2]);
      return repository && Response.json(describe(repository));
    }
    if (url.pathname === "/search/issues") {
      const words = (url.searchParams.get("q") ?? "").split(" ").filter(Boolean);
      const named = words.filter((w) => w.startsWith("repo:")).map((w) => w.slice(5));
      const text = words.filter((w) => !/^(repo|is|assignee):/.test(w)).join(" ");
      const sources = repositories.filter((repository) => named.includes(fullName(repository)));
      const broken = sources.map(failed).find(Boolean);
      if (broken) return broken;
      const hits = sources
        .flatMap((repository) => repository.issues.map((row) => ({ repository, row })))
        .filter(
          ({ row }) =>
            !row.pullRequest &&
            (!words.includes("is:open") || row.state === "open") &&
            (!words.includes("is:closed") || row.state === "closed") &&
            words
              .filter((w) => w.startsWith("assignee:"))
              .every((w) => row.assignees.includes(w.slice(9))) &&
            (row.title + "\n" + row.body).toLowerCase().includes(text.toLowerCase()),
        );
      return paged(
        url,
        hits.map(({ repository, row }) => issue(repository, row)),
        (items) => ({ total_count: hits.length, incomplete_results: false, items }),
      );
    }
    if (parts[0] !== "repositories") return undefined;
    const repository = repositories.find((r) => String(r.id) === parts[1]);
    if (!repository) return undefined;
    if (parts.length === 2) return Response.json(describe(repository));
    if (parts[2] !== "issues") return undefined;
    const broken = failed(repository);
    if (broken) return broken;
    if (parts.length === 3) {
      const state = url.searchParams.get("state") ?? "open";
      const assignee = url.searchParams.get("assignee");
      return paged(
        url,
        repository.issues
          .filter(
            (row) =>
              (state === "all" || row.state === state) &&
              (assignee === null || row.assignees.includes(assignee)),
          )
          .map((row) => issue(repository, row)),
      );
    }
    const row = repository.issues.find((i) => String(i.number) === parts[3]);
    if (!row) return undefined;
    if (parts.length === 4) return Response.json(issue(repository, row));
    if (parts[4] !== "comments" || parts.length !== 5) return undefined;
    return paged(
      url,
      (row.comments ?? []).map((comment, at) => ({
        id: comment.id,
        user: { login: comment.author },
        body: comment.body,
        created_at: stamp(at),
        updated_at: stamp(at),
        html_url: `https://${host}/${fullName(repository)}/issues/${row.number}#issuecomment-${comment.id}`,
      })),
    );
  }
  return { repositories, routes };
}

/** Calls the scripted routes without HTTPS, reading each status the way the GitHub driver does. */
export function directRequest(
  host: string,
  routes: (call: Call, body: unknown) => Response | undefined,
  log: Call[],
): GitHubRequest {
  return async ({ path, method = "GET", body }) => {
    const url = new URL(path, "https://" + host);
    const call = { host, path: url.pathname + url.search, method };
    log.push(call);
    const response = routes(call, body ?? null) ?? new Response(null, { status: 404 });
    const { status } = response;
    if (status === 401) return { kind: "failed", reason: "loginExpired" };
    if (status === 429) return { kind: "failed", reason: "rateLimited" };
    if (status === 403) return { kind: "failed", reason: "forbidden" };
    if (status === 404) return { kind: "failed", reason: "notVisible" };
    if (status >= 500) return { kind: "failed", reason: "unreachable" };
    if (status < 200 || status >= 300) return { kind: "failed", reason: "unexpectedResponse" };
    const next = /<([^<>]+)>\s*;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1];
    const text = await response.text();
    return { kind: "ok", status, body: text ? JSON.parse(text) : null, next: next ?? null };
  };
}
