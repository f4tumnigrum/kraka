import * as v from "valibot";
import type {
  ForgeIssue,
  ForgeIssueDetail,
  ForgeIssuePull,
  ForgeIssueSearchRequest,
  ForgeIssueState,
  ForgePull,
  ForgeRepository,
  ForgeRepositoryRole,
  ForgeUnavailableReason,
} from "@kraka/protocol";
import type { GitHubRequest, GitHubResponse } from "./forge-account";

export const ISSUE_PAGE_SIZE = 30;
export const ISSUE_COMMENT_PAGE_SIZE = 100;
export const ISSUE_COMMENT_PAGES = 3;
const ISSUE_PULL_LIMIT = 50;

/** A platform read that did not produce a usable answer. The reason is the only detail kept. */
export class IssueReadFailure extends Error {
  constructor(readonly reason: ForgeUnavailableReason) {
    super(reason);
  }
}
export type IssueFilters = Pick<ForgeIssueSearchRequest, "state" | "assignee" | "text">;
/** One verified account on one host. `graphql` posts to that host's GraphQL endpoint. */
export type IssueReader = {
  request: GitHubRequest;
  graphql(body: { query: string; variables: Record<string, unknown> }): Promise<GitHubResponse>;
};

const id = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const time = v.pipe(
  v.string(),
  v.transform((text) => Date.parse(text)),
  v.number(),
  v.safeInteger(),
  v.minValue(0),
);
const user = v.nullable(v.object({ login: v.pipe(v.string(), v.minLength(1)) }));
const page = v.pipe(v.string(), v.url());
const issue = v.object({
  number: id,
  title: v.string(),
  body: v.optional(v.nullable(v.string())),
  state: v.picklist(["open", "closed"]),
  state_reason: v.optional(v.nullable(v.string())),
  user,
  assignees: v.optional(v.array(v.object({ login: v.pipe(v.string(), v.minLength(1)) })), []),
  labels: v.optional(
    v.array(v.union([v.string(), v.object({ name: v.optional(v.nullable(v.string())) })])),
    [],
  ),
  comments: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0)), 0),
  created_at: time,
  updated_at: time,
  html_url: page,
  repository_url: v.string(),
  pull_request: v.optional(v.unknown()),
});
type RawIssue = v.InferOutput<typeof issue>;
const comment = v.object({
  id,
  user,
  body: v.optional(v.nullable(v.string())),
  created_at: time,
  updated_at: time,
  html_url: page,
});
const repositoryFacts = v.object({
  id,
  full_name: v.pipe(v.string(), v.regex(/^[^/\s]+\/[^/\s]+$/)),
  permissions: v.optional(
    v.object({
      admin: v.optional(v.boolean()),
      maintain: v.optional(v.boolean()),
      push: v.optional(v.boolean()),
      triage: v.optional(v.boolean()),
      pull: v.optional(v.boolean()),
    }),
  ),
});

function body(response: GitHubResponse) {
  if (response.kind === "failed") throw new IssueReadFailure(response.reason);
  return response;
}
function parse<S extends v.GenericSchema>(schema: S, value: unknown) {
  const parsed = v.safeParse(schema, value);
  if (!parsed.success) throw new IssueReadFailure("unexpectedResponse");
  return parsed.output;
}
const closedLabels: Record<string, string> = {
  completed: "Closed as completed",
  not_planned: "Closed as not planned",
  duplicate: "Closed as duplicate",
};
/** GitHub's own wording for the state, beside the category every tracker shares. */
export function issueState(raw: Pick<RawIssue, "state" | "state_reason">): ForgeIssueState {
  if (raw.state === "open") return { category: "open", label: "Open" };
  return { category: "closed", label: closedLabels[raw.state_reason ?? ""] ?? "Closed" };
}
function repositoryName(url: string) {
  const [, name] = /\/repos\/([^/]+\/[^/]+)$/.exec(url) ?? [];
  if (!name) throw new IssueReadFailure("unexpectedResponse");
  return name;
}
function summary(repository: ForgeRepository, raw: RawIssue, readAt: number): ForgeIssue {
  return {
    key: { repository, number: raw.number },
    repositoryName: repositoryName(raw.repository_url),
    title: raw.title,
    state: issueState(raw),
    author: raw.user?.login ?? null,
    assignees: raw.assignees.map((assignee) => assignee.login),
    labels: raw.labels
      .map((label) => (typeof label === "string" ? label : (label.name ?? "")))
      .filter(Boolean),
    comments: raw.comments,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    url: raw.html_url,
    readAt,
  };
}

/** Locates the repository by its permanent ID and reports what the account may do there. */
export async function readIssueRepository(reader: IssueReader, repository: ForgeRepository) {
  const found = parse(
    repositoryFacts,
    body(await reader.request({ path: `/repositories/${encodeURIComponent(repository.id)}` })).body,
  );
  if (String(found.id) !== repository.id) throw new IssueReadFailure("unexpectedResponse");
  const granted = found.permissions;
  const role: ForgeRepositoryRole = !granted
    ? null
    : granted.admin
      ? "admin"
      : granted.maintain
        ? "maintain"
        : granted.push
          ? "write"
          : granted.triage
            ? "triage"
            : granted.pull
              ? "read"
              : null;
  return { name: found.full_name, role };
}

/**
 * One page of one repository's issues, newest update first. Filtering by state or assignee lists the
 * repository by ID. A text filter needs the search endpoint, which only takes the repository's name,
 * so every hit is checked against the name the ID resolved to a moment earlier.
 */
export async function listIssues(
  reader: IssueReader,
  repository: ForgeRepository,
  filters: IssueFilters,
  pageNumber: number,
  now: () => number,
) {
  const text = filters.text?.trim() ?? "";
  const query = new URLSearchParams();
  let path: string;
  let expected: string | null = null;
  if (text) {
    expected = (await readIssueRepository(reader, repository)).name;
    query.set(
      "q",
      [
        `repo:${expected}`,
        "is:issue",
        ...(filters.state === "all" ? [] : [`is:${filters.state}`]),
        ...(filters.assignee === null ? [] : [`assignee:${filters.assignee}`]),
        text,
      ].join(" "),
    );
    query.set("order", "desc");
    path = "/search/issues";
  } else {
    query.set("state", filters.state);
    if (filters.assignee !== null) query.set("assignee", filters.assignee);
    query.set("direction", "desc");
    path = `/repositories/${encodeURIComponent(repository.id)}/issues`;
  }
  query.set("sort", "updated");
  query.set("per_page", String(ISSUE_PAGE_SIZE));
  query.set("page", String(pageNumber));
  const response = body(await reader.request({ path: `${path}?${query}` }));
  const rows = parse(
    v.array(issue),
    text ? parse(v.object({ items: v.array(v.unknown()) }), response.body).items : response.body,
  );
  const readAt = now();
  const issues = rows
    // The listing mixes in pull requests. A search may be widened by qualifiers typed into the text.
    .filter(
      (row) =>
        row.pull_request === undefined &&
        (expected === null ||
          repositoryName(row.repository_url).toLowerCase() === expected.toLowerCase()),
    )
    .map((row) => summary(repository, row, readAt));
  return { issues, more: response.next !== null };
}

export type IssueContent =
  | { kind: "issue"; issue: ForgeIssue; body: string }
  | { kind: "pullRequest"; pull: ForgePull };
/** The issue as the platform shows it now, addressed by permanent repository ID and number. */
export async function readIssueContent(
  reader: IssueReader,
  key: ForgeIssue["key"],
  now: () => number,
): Promise<IssueContent> {
  const raw = parse(
    issue,
    body(
      await reader.request({
        path: `/repositories/${encodeURIComponent(key.repository.id)}/issues/${key.number}`,
      }),
    ).body,
  );
  if (raw.number !== key.number) throw new IssueReadFailure("unexpectedResponse");
  if (raw.pull_request !== undefined) return { kind: "pullRequest", pull: key };
  return { kind: "issue", issue: summary(key.repository, raw, now()), body: raw.body ?? "" };
}

export async function readIssueDiscussion(
  reader: IssueReader,
  key: ForgeIssue["key"],
): Promise<ForgeIssueDetail["discussion"]> {
  const comments: ForgeIssueDetail["discussion"]["comments"] = [];
  let path: string | null =
    `/repositories/${encodeURIComponent(key.repository.id)}/issues/${key.number}/comments?per_page=${ISSUE_COMMENT_PAGE_SIZE}`;
  for (let read = 0; path !== null && read < ISSUE_COMMENT_PAGES; read++) {
    const response = body(await reader.request({ path }));
    for (const row of parse(v.array(comment), response.body))
      comments.push({
        id: String(row.id),
        author: row.user?.login ?? null,
        body: row.body ?? "",
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        url: row.html_url,
      });
    path = response.next;
  }
  return { comments, complete: path === null };
}

const pullNode = v.object({
  number: id,
  title: v.string(),
  state: v.picklist(["OPEN", "CLOSED", "MERGED"]),
  url: page,
  repository: v.object({ databaseId: id, nameWithOwner: v.pipe(v.string(), v.minLength(1)) }),
});
const connection = <S extends v.GenericSchema>(node: S) =>
  v.object({
    nodes: v.array(v.nullable(node)),
    pageInfo: v.object({ hasNextPage: v.boolean() }),
  });
const references = v.object({
  data: v.object({
    repository: v.object({
      databaseId: id,
      issue: v.object({
        closedByPullRequestsReferences: connection(pullNode),
        timelineItems: connection(
          v.object({
            willCloseTarget: v.optional(v.boolean()),
            source: v.optional(v.nullable(v.unknown())),
          }),
        ),
      }),
    }),
  }),
  errors: v.optional(v.undefined()),
});
const referenceQuery = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){databaseId issue(number:$number){closedByPullRequestsReferences(first:${ISSUE_PULL_LIMIT},includeClosedPrs:true){nodes{...pull} pageInfo{hasNextPage}} timelineItems(first:100,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{... on CrossReferencedEvent{willCloseTarget source{... on PullRequest{...pull}}}} pageInfo{hasNextPage}}}}} fragment pull on PullRequest{number title state url repository{databaseId nameWithOwner}}`;

/**
 * Pull requests that will close the issue, and pull requests that only mention it. One listed both
 * ways counts as closing. A platform that does not answer leaves the relation unknown.
 */
export async function readIssuePulls(
  reader: IssueReader,
  key: ForgeIssue["key"],
  name: string,
): Promise<ForgeIssueDetail["pulls"]> {
  const [owner = "", repository = ""] = name.split("/");
  const response = await reader.graphql({
    query: referenceQuery,
    variables: { owner, name: repository, number: key.number },
  });
  const parsed = response.kind === "ok" ? v.safeParse(references, response.body) : null;
  const found = parsed?.success ? parsed.output.data.repository : null;
  // The name only located the repository. An answer about another ID says nothing about this issue.
  if (!found || String(found.databaseId) !== key.repository.id)
    return { items: [], coverage: "unknown" };
  const { closedByPullRequestsReferences: closing, timelineItems: timeline } = found.issue;
  const items = new Map<string, ForgeIssuePull>();
  const add = (raw: unknown, relation: ForgeIssuePull["relation"]) => {
    const node = v.safeParse(pullNode, raw);
    if (!node.success) return;
    const pull = node.output;
    const place = `${pull.repository.databaseId}#${pull.number}`;
    if (items.get(place)?.relation === "closing") return;
    items.set(place, {
      pull: {
        repository: { ...key.repository, id: String(pull.repository.databaseId) },
        number: pull.number,
      },
      repositoryName: pull.repository.nameWithOwner,
      relation,
      title: pull.title,
      state: pull.state === "OPEN" ? "open" : pull.state === "MERGED" ? "merged" : "closed",
      url: pull.url,
    });
  };
  for (const node of closing.nodes) add(node, "closing");
  for (const event of timeline.nodes)
    if (event) add(event.source, event.willCloseTarget ? "closing" : "mention");
  return {
    items: [...items.values()],
    coverage:
      closing.pageInfo.hasNextPage || timeline.pageInfo.hasNextPage ? "truncated" : "complete",
  };
}
