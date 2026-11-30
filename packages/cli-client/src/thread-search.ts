import { parseArgs } from "node:util";
import * as v from "valibot";
import {
  EnvironmentIdSchema,
  SearchQuerySchema,
  ThreadIdSchema,
  canonicalJson,
  type SearchHit,
} from "@kraka/protocol";
import {
  SearchProgress,
  cachedSearchItem,
  formatSearchLocator,
  formatThreadLink,
  parseSearchLocator,
  reopenSearchHit,
} from "@kraka/client-runtime";
import { deviceDirectory, withListConnection, withThread } from "./thread-pages";

function searchArgs(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      "device-dir": { type: "string" },
      endpoint: { type: "string" },
      environment: { type: "string", multiple: true },
      project: { type: "string" },
      thread: { type: "string" },
      text: { type: "string" },
      after: { type: "string" },
      hit: { type: "string" },
    },
  });
  return values;
}
function requiredText(text: string | undefined) {
  if (text === undefined || !/\S/u.test(text)) throw Error("Expected --text with visible text");
  return text;
}
/** A timeline hit prints its durable locator. Any hit prints a link to the thread it belongs to. */
function printHit(hit: SearchHit) {
  return hit.kind === "timeline"
    ? {
        ...hit,
        hit: formatSearchLocator(hit.locator),
        link: formatThreadLink({
          environmentId: hit.locator.environmentId,
          threadId: hit.locator.viewingThreadId,
        }),
      }
    : { ...hit, link: formatThreadLink(hit) };
}

const resumeSchema = v.strictObject({
  text: v.string(),
  environments: v.array(
    v.strictObject({ environmentId: EnvironmentIdSchema, next: v.nullable(v.string()) }),
  ),
});
const resumePrefix = "kraka-search:";
function parseResume(token: string, text: string) {
  try {
    if (!token.startsWith(resumePrefix)) throw Error("Missing prefix");
    const parsed = v.parse(
      resumeSchema,
      JSON.parse(decodeURIComponent(token.slice(resumePrefix.length))),
    );
    if (parsed.text !== text) throw Error("Another query");
    return parsed.environments;
  } catch {
    throw Error("Invalid or mismatched search continuation");
  }
}

/** Searches every named environment. One that cannot be reached keeps the result partial. */
export async function threadsSearchCli(args: string[]) {
  const values = searchArgs(args),
    text = requiredText(values.text),
    dir = deviceDirectory(values);
  const resumed = values.after ? parseResume(values.after, text) : null;
  const named =
    values.environment ?? (process.env.KRAKA_ENVIRONMENT ? [process.env.KRAKA_ENVIRONMENT] : []);
  const targets =
    resumed ?? named.map((id) => ({ environmentId: v.parse(EnvironmentIdSchema, id), next: null }));
  if (!targets.length) throw Error("Expected --environment or KRAKA_ENVIRONMENT");
  if (values.endpoint && targets.length > 1)
    throw Error("--endpoint names one environment; use saved routes for several");
  const query = v.parse(SearchQuerySchema, { kind: "threads", text });
  const progress = new SearchProgress(targets.map((target) => target.environmentId));
  await Promise.all(
    targets.map(async ({ environmentId, next }) => {
      try {
        await withListConnection(environmentId, dir, values, async (client) => {
          const receipt = await client.search(query, next);
          if (receipt.kind === "accepted" && receipt.result.kind === "threadSearch")
            progress.page(environmentId, receipt.result.page);
          else if (receipt.kind === "rejected" && receipt.failure.kind === "cursorExpired")
            progress.expired(environmentId);
          else throw Error("Search unavailable");
        });
      } catch {
        progress.disconnected(environmentId);
      }
    }),
  );
  const environments = progress.environments();
  // A read that never started resumes with no token. An expired one needs a fresh query.
  const open = environments.flatMap((state) =>
    state.status === "complete" || state.status === "expired"
      ? []
      : [
          {
            environmentId: state.environmentId,
            next:
              "next" in state
                ? state.next
                : (resumed?.find((r) => r.environmentId === state.environmentId)?.next ?? null),
          },
        ],
  );
  console.log(
    JSON.stringify({
      kind: "searchPage",
      text,
      coverage: progress.coverage,
      hits: progress.hits().map(printHit),
      environments,
      continuation: open.length
        ? resumePrefix + encodeURIComponent(canonicalJson({ text, environments: open }))
        : null,
    }),
  );
}

/** Finds text inside one thread in timeline order, including the history it inherited. */
export async function threadsFindCli(args: string[]) {
  const values = searchArgs(args),
    text = requiredText(values.text);
  if (!values.thread) throw Error("Expected --thread ID");
  const threadId = v.parse(ThreadIdSchema, values.thread);
  const environmentId = values.environment?.[0] ?? process.env.KRAKA_ENVIRONMENT ?? "";
  await withThread(
    environmentId,
    threadId,
    async (client) => {
      const receipt = await client.rpc("thread.search", {
        query: { kind: "timeline", threadId, text },
        continuation: values.after ?? null,
      });
      if (receipt.kind !== "accepted" || receipt.result.kind !== "threadSearch")
        throw Error(receipt.kind === "rejected" ? receipt.failure.kind : "Search unavailable");
      const page = receipt.result.page;
      console.log(
        JSON.stringify({
          kind: "findPage",
          text,
          coverage: page.coverage,
          hits: page.hits.map(printHit),
          checked: page.checked,
          snapshot: page.snapshot,
          continuation: page.next,
        }),
      );
    },
    deviceDirectory(values),
    values.endpoint ?? process.env.KRAKA_ENDPOINT,
  );
}

/** Reopens a saved hit at its source. The cached copy is reported as it was before the reread. */
export async function threadsLocateCli(args: string[]) {
  const values = searchArgs(args);
  if (!values.hit) throw Error("Expected --hit TOKEN");
  const locator = parseSearchLocator(values.hit);
  await withThread(
    locator.environmentId,
    locator.viewingThreadId,
    async (client, initial, cache) => {
      const cached = cachedSearchItem(cache.read(), locator, initial.installed.head);
      const { location, page } = await reopenSearchHit(client, locator);
      console.log(
        JSON.stringify({
          kind: location.kind,
          cached,
          ...(location.kind === "located" && page
            ? {
                hit: formatSearchLocator({ ...location.locator, anchor: null }),
                locator: location.locator,
                position: location.position,
                item: location.item,
                verifiedAt: page.verifiedAt,
                page: { anchor: page.anchor, rows: page.rows, olderAnchor: page.olderAnchor },
              }
            : {}),
        }),
      );
    },
    deviceDirectory(values),
    values.endpoint ?? process.env.KRAKA_ENDPOINT,
  );
}
