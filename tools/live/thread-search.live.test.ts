// Live cases 3; required groups ["1.", "2.", "3."]
// Live shell bash
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as v from "valibot";
import {
  MessageSchema,
  SearchLocatorSchema,
  SearchPageSchema,
  ThreadIdSchema,
  ThreadPullLinkSchema,
  keyString,
  type CommandReceipt,
  type SearchHit,
  type SearchPage,
  type ThreadId,
  type ThreadPullLink,
} from "@kraka/protocol";
import { SearchProgress, formatSearchLocator } from "@kraka/client-runtime";
import { accepted } from "../fixtures/common/writer-fixture";
import { publicationScenario, settled } from "../fixtures/forge/forge-publication";
import { commandId as command } from "../fixtures/shared/command-id";
import { hostRelease } from "../fixtures/common/installed";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { threadFixture } from "../fixtures/common/thread-resume";
import type {
  CompletedSearchPage,
  IndexCoverage,
  SearchControl,
} from "../fixtures/common/thread-search-controls";
import { installArtifact } from "../release/package-release";

let installedCliDirectory: string;
let installedCli: string;

beforeAll(async () => {
  installedCliDirectory = await mkdtemp(join(tmpdir(), "kraka-s57-cli-"));
  const artifact = await hostRelease(installedCliDirectory);
  installedCli = await installArtifact(artifact, join(installedCliDirectory, "prefix"));
}, 120_000);

afterAll(async () => {
  if (installedCliDirectory) await removeFixtureState(installedCliDirectory);
}, 60000);

async function runInstalledCli(args: string[]) {
  const child = Bun.spawn([installedCli, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30000,
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0)
    throw Error(
      `Installed kraka ${args.slice(0, 2).join(" ")} ${child.signalCode ? `did not exit within 30000 ms (${child.signalCode})` : `failed with exit ${code}`}: ${stderr}`,
    );
  return JSON.parse(stdout);
}

type Fixture = Parameters<Parameters<typeof threadFixture>[0]>[0];
const hit = v.object({
  kind: v.string(),
  field: v.string(),
  quality: v.string(),
  hit: v.optional(v.string()),
  locator: v.optional(SearchLocatorSchema),
  threadId: v.optional(v.string()),
});
const cliPage = v.object({
  coverage: v.picklist(["complete", "partial"]),
  hits: v.array(hit),
  continuation: v.nullable(v.string()),
});
const located = v.object({
  kind: v.string(),
  cached: v.nullable(v.object({ verified: v.boolean(), row: v.unknown() })),
  hit: v.optional(v.string()),
  locator: v.optional(SearchLocatorSchema),
  position: v.optional(v.string()),
  item: v.optional(v.unknown()),
  verifiedAt: v.optional(v.object({ through: v.string() })),
  page: v.optional(v.object({ anchor: v.string(), rows: v.array(v.unknown()) })),
});
/** Identifiers are branded strings. The seeds they are compared with are plain text. */
const same = (actual: unknown, expected: unknown) => expect(actual).toEqual(expected);

function thread(id: string, projectId: string, title = id) {
  return {
    objectType: "thread",
    value: { id, projectId, worktreeId: null, title, lineage: { kind: "root" }, version: "1" },
  };
}
function message(threadId: string, id: string, text: string) {
  return {
    objectType: "message",
    value: v.parse(MessageSchema, {
      id,
      threadId,
      roundId: null,
      author: { kind: "person", id: "person-live" },
      text,
      references: [],
      attachments: [],
      version: "1",
    }),
  };
}
function searchPage(receipt: CommandReceipt) {
  return accepted(receipt, "threadSearch").page;
}
const hitThread = (found: SearchHit): string =>
  found.kind === "timeline" ? found.locator.viewingThreadId : found.threadId;
const pulls = (page: SearchPage) =>
  page.hits.flatMap((found) => (found.kind === "pull" ? [found] : []));
/** The threads a page found for each permanent repository, in the page's order. */
function byRepository(page: SearchPage) {
  const threads: Record<string, string[]> = {};
  for (const found of pulls(page)) {
    const repository = found.link.pull.repository.id;
    threads[repository] = [...(threads[repository] ?? []), found.threadId];
  }
  return threads;
}

test("1. Search metadata and confirmed links (J-6.3)", async () => {
  await publicationScenario(
    async (f) => {
      const { tool } = f;
      console.log(Bun.spawnSync(["git", "--version"]).stdout.toString().trim());
      const control = (request: SearchControl) => tool.control("search", { command: request });
      // The peer numbers the published pull request 7.
      f.peer.nextNumber = 7;
      const work = await f.checkout("publish the harbor change");
      writeFileSync(join(work.path, "version.txt"), "published for search\n");
      const owner = await f.device(work.threadId);
      const operation = command();
      accepted(
        await owner.rpc(
          "forge.publish",
          work.publish({
            source: "feature/aurora-s57",
            createBranch: true,
            commit: { paths: ["version.txt"], message: "Publish for search" },
            push: true,
            pullRequest: { title: "Aurora change", body: "" },
          }),
          operation,
        ),
        "forgeOperation",
      );
      // The daemon confirms the pull request and commits the link with its proof.
      await owner.progress(operation, settled);
      const confirmed = f.links(work.threadId)[0];
      if (!confirmed) throw Error("The daemon did not commit the confirmed link");
      expect(confirmed.pull.number).toBe(7);
      expect(f.peer.pulls.map((pull) => pull.number)).toEqual([7]);

      const otherDirectory = join(dirname(tool.cwd), "atlas-notes-s57");
      mkdirSync(otherDirectory);
      const other = accepted(
        (await tool.send("project.register", { realPath: realpathSync.native(otherDirectory) }))
          .receipt,
        "projectRegistered",
      ).project;
      const first = tool.project.id;
      await tool.control("rows", {
        rows: [
          thread("title-thread", first, "Saffron rollout notes"),
          thread("body-thread", first),
          thread("pair-thread", first),
          thread("atlas-thread", other.id),
          thread("gadget-thread", other.id),
          message("body-thread", "body-message", "Keep the cobalt ledger entry"),
        ],
      });
      // The same pull request belongs to a second thread. Another repository also has a number 7.
      const { stackPosition: _position, ...link } = confirmed;
      const otherRepository = { ...confirmed.pull.repository, id: "202" };
      const gadget = {
        ...link,
        threadId: v.parse(ThreadIdSchema, "gadget-thread"),
        projectId: other.id,
        pull: { repository: otherRepository, number: 7 },
        url: `https://${otherRepository.host}/team/gadget/pull/7`,
        repositoryName: "team/gadget",
        source: { repository: otherRepository, name: "feature/gadget" },
        target: { repository: otherRepository, name: "main" },
        title: "Gadget change",
        origin: "explicit" as const,
        commandId: command(),
      };
      const pair = {
        ...link,
        threadId: v.parse(ThreadIdSchema, "pair-thread"),
        origin: "explicit" as const,
        commandId: command(),
      };
      for (const row of [pair, gadget]) {
        const committed = v.parse(ThreadPullLinkSchema, await control({ kind: "link", link: row }));
        same(f.links(committed.threadId), [committed]);
      }
      const search = async (
        device: { rpc: typeof owner.rpc },
        text: string,
        continuation: string | null = null,
      ) =>
        searchPage(
          await device.rpc("thread.search", { query: { kind: "threads", text }, continuation }),
        );
      const mobile = await f.device(work.threadId, "mobile");
      const widgetThreads = [String(work.threadId), "pair-thread"].sort();

      // Each field finds its own thread.
      const title = await search(owner, "saffron");
      same(
        title.hits.map((found) => [hitThread(found), found.field, found.quality]),
        [["title-thread", "title", "prefix"]],
      );
      const body = await search(owner, "COBALT ledger");
      same(
        body.hits.map((found) => [hitThread(found), found.field]),
        [["body-thread", "message"]],
      );
      expect(body.coverage).toBe("complete");
      // The checkout's branch finds its thread, and so does the linked source branch of the pair.
      const branch = await search(owner, "aurora-s57");
      same(
        branch.hits.flatMap((found) =>
          found.kind === "thread" && found.field === "branch"
            ? [[found.threadId, found.matched]]
            : [],
        ),
        widgetThreads.map((id) => [id, "feature/aurora-s57"]),
      );
      // Two registered directories carry two project names.
      const projects = await search(owner, "atlas-notes");
      same(
        projects.hits.map((found) => [hitThread(found), found.field]),
        [
          ["atlas-thread", "project"],
          ["gadget-thread", "project"],
        ],
      );
      const firstProject = await search(owner, "repo");
      const inFirst = firstProject.hits.flatMap((found) =>
        found.field === "project" ? [hitThread(found)] : [],
      );
      expect(inFirst).toContain("title-thread");
      expect(inFirst).toContain(String(work.threadId));
      expect(inFirst).not.toContain("atlas-thread");
      // The second device has no right on the second project.
      expect((await search(mobile, "atlas-notes")).hits).toEqual([]);

      // A number is scoped to each authorized repository.
      const numbered = await search(owner, "7");
      same(byRepository(numbered), {
        [confirmed.pull.repository.id]: widgetThreads,
        "202": ["gadget-thread"],
      });
      same(byRepository(await search(mobile, "#7")), {
        [confirmed.pull.repository.id]: widgetThreads,
      });
      const widget = await search(owner, confirmed.url);
      same(byRepository(widget), { [confirmed.pull.repository.id]: widgetThreads });
      same(byRepository(await search(owner, gadget.url)), { "202": ["gadget-thread"] });
      expect(pulls(await search(mobile, gadget.url))).toEqual([]);
      // Each hit carries the stored row, and both directions read the same rows.
      const stored = (links: ThreadPullLink[]) =>
        [...links].sort((a, b) => (a.threadId < b.threadId ? -1 : 1));
      const rows = stored([...f.links(work.threadId), ...f.links(pair.threadId)]);
      same(stored(pulls(widget).map((found) => found.link)), rows);
      same(stored(f.pullThreads(confirmed.pull)), rows);

      // The repository is renamed. The key stays and the terms follow the stored row.
      const renamed = {
        url: `https://${confirmed.pull.repository.host}/team/widget-renamed/pull/7`,
        title: "Aurora change, renamed",
        repositoryName: "team/widget-renamed",
        checkedAt: Date.now(),
      };
      for (const threadId of [work.threadId, pair.threadId])
        await control({
          kind: "refreshLink",
          key: { threadId, pull: confirmed.pull },
          attributes: renamed,
        });
      expect(pulls(await search(owner, confirmed.url))).toEqual([]);
      const refreshed = await search(owner, renamed.url);
      same(byRepository(refreshed), { [confirmed.pull.repository.id]: widgetThreads });
      same(
        pulls(refreshed).map((found) => [found.link.title, found.link.repositoryName]),
        widgetThreads.map(() => [renamed.title, renamed.repositoryName]),
      );
      same(byRepository(await search(owner, "7")), {
        [confirmed.pull.repository.id]: widgetThreads,
        "202": ["gadget-thread"],
      });
      // At the query head each direction still resolves one row per thread and pull request.
      const after = stored(f.pullThreads(confirmed.pull));
      expect(after.map((row) => String(row.threadId))).toEqual(widgetThreads);
      for (const row of after) same(f.links(row.threadId), [row]);
      expect(f.pullThreads(gadget.pull)).toHaveLength(1);
      await Promise.all([owner.close(), mobile.close()]);
    },
    { writer: "thread-search" },
  );
}, 480000);

function cliFor(f: Fixture) {
  const base = ["--endpoint", f.f.endpoint, "--device-dir", join(f.pairing.stateDir, "device-0")];
  return (name: string, args: string[]) => runInstalledCli(["threads", name, ...args, ...base]);
}
const activity = (threadId: ThreadId, phase: "started" | "ended") => ({
  threadId,
  instanceId: "slice57-fixture",
  nativeSessionId: "slice57-session",
  epoch: 1,
  eventId: "event-" + phase,
  callId: "native-call-w",
  attemptId: "slice57-attempt",
  nativeRootTurnId: "slice57-root",
  phase,
  inputJson: phase === "started" ? JSON.stringify({ command: "bun run build" }) : null,
  outputText: phase === "ended" ? "finished" : null,
  exitCode: phase === "ended" ? 0 : null,
  at: phase === "started" ? 10 : 20,
});

test("2. Reopen an old hit (J-3.3, S-STATE-053)", async () => {
  await threadFixture(async (f) => {
    const threadId = f.threadId,
      environment = f.pairing.identity.id,
      cli = cliFor(f);
    await f.start();
    await f.seed([message(threadId, "known-message", "Keep the vermilion ledger balanced")]);
    await f.search({
      kind: "plan",
      threadId,
      planId: "known-plan",
      items: [
        { id: "1", text: "Audit the vermilion ledger", state: "active" },
        { id: "2", text: "Report the totals", state: "pending" },
      ],
    });
    await f.control({ activity: activity(threadId, "started") });
    await f.control({
      transactions: Array.from({ length: 45 }, (_, index) => [
        message(threadId, "later-" + String(index).padStart(2, "0"), "later entry " + index),
      ]),
    });
    // None of the three sits in the recent window a fresh subscription installs.
    const reader = await f.connect("owner", { minor: 2, timeline: true }),
      opened = await reader.client.open(threadId, null);
    if ((await opened.receipt).kind !== "accepted") throw Error("Thread subscription rejected");
    await reader.until(() => opened.sub.state.status === "current", "thread snapshot installed");
    const window = reader.cache.read().rows;
    expect(
      window[
        keyString({ objectType: "message", id: v.parse(MessageSchema.entries.id, "known-message") })
      ],
    ).toBeUndefined();
    expect(Object.values(window).filter(({ row }) => row?.objectType === "message")).toHaveLength(
      40,
    );
    await reader.close();

    const target = ["--thread", threadId, "--environment", environment];
    const found = v.parse(cliPage, await cli("find", [...target, "--text", "VERMILION ledger"]));
    expect(found.coverage).toBe("complete");
    same(
      found.hits.map((item) => [item.field, item.locator?.itemId, item.locator?.sourceThreadId]),
      [
        ["message", "known-message", threadId],
        ["plan", "known-plan", threadId],
      ],
    );
    const [messageHit, planHit] = found.hits;
    if (!messageHit?.hit || !planHit?.hit || !messageHit.locator || !planHit.locator)
      throw Error("Expected two saved hits");
    expect(BigInt(messageHit.locator.createdPosition)).toBeLessThan(
      BigInt(planHit.locator.createdPosition),
    );
    const openedMessage = v.parse(located, await cli("locate", ["--hit", messageHit.hit]));
    expect(openedMessage).toMatchObject({
      kind: "located",
      cached: null,
      position: messageHit.locator.createdPosition,
      item: { kind: "message", message: { id: "known-message" } },
    });
    expect(JSON.stringify(openedMessage.page?.rows)).toContain("known-message");
    const openedPlan = v.parse(located, await cli("locate", ["--hit", planHit.hit]));
    expect(openedPlan).toMatchObject({
      kind: "located",
      position: planHit.locator.createdPosition,
      item: {
        kind: "plan",
        plan: { id: "known-plan", items: [{ text: "Audit the vermilion ledger" }, {}] },
      },
    });
    // The surrounding history holds the neighbours of the plan's position.
    expect(JSON.stringify(openedPlan.page?.rows)).toContain("known-message");

    // The working item is read from history and saved as a durable locator while it runs.
    const history = await cli("history", [...target, "--kind", "activities"]);
    const working = v.parse(
      v.object({
        value: v.object({
          id: v.string(),
          phase: v.string(),
          createdPosition: v.string(),
          version: v.string(),
        }),
      }),
      history.rows.find((row: { objectType: string }) => row.objectType === "timelineItem"),
    ).value;
    expect(working.phase).toBe("started");
    const saved = formatSearchLocator(
      v.parse(SearchLocatorSchema, {
        environmentId: environment,
        viewingThreadId: threadId,
        sourceThreadId: threadId,
        kind: "timelineItem",
        itemId: working.id,
        createdPosition: working.createdPosition,
        observedVersion: working.version,
        anchor: null,
      }),
    );
    const running = v.parse(located, await cli("locate", ["--hit", saved]));
    expect(running).toMatchObject({
      kind: "located",
      position: working.createdPosition,
      item: { kind: "timelineItem", item: { id: working.id, phase: "started" } },
    });

    // The client is closed. W completes, nothing mentions it again and the saved cursor expires.
    await f.control({ activity: activity(threadId, "ended") });
    const head = v.parse(v.object({ head: v.string() }), await f.search({ kind: "head" })).head;
    await f.control({ floor: head });
    const again = v.parse(cliPage, await cli("find", [...target, "--text", "vermilion ledger"]));
    same(
      again.hits.map((item) => item.hit),
      [messageHit.hit, planHit.hit],
    );
    const completed = v.parse(located, await cli("locate", ["--hit", saved]));
    // The new recent window is installed, yet the old running copy is not verified by it.
    expect(completed.cached).toMatchObject({
      verified: false,
      row: { value: { id: working.id, phase: "started" } },
    });
    expect(completed).toMatchObject({
      kind: "located",
      position: working.createdPosition,
      item: { kind: "timelineItem", item: { id: working.id, phase: "ended" } },
    });
    const reread = v.parse(
      v.array(v.object({ objectType: v.string(), value: v.object({ id: v.string() }) })),
      completed.page?.rows,
    );
    expect(reread.filter((row) => row.value.id === working.id)).toHaveLength(1);
    expect(JSON.stringify(completed.page?.rows)).toContain('"phase":"ended"');
    expect(completed.page?.anchor).not.toBe(running.page?.anchor);
    expect(BigInt(completed.verifiedAt?.through ?? "0")).toBeGreaterThan(
      BigInt(running.verifiedAt?.through ?? "0"),
    );
    // Once that page is installed at the current head, the same read reports it verified.
    const verified = v.parse(located, await cli("locate", ["--hit", saved]));
    expect(verified.cached).toMatchObject({
      verified: true,
      row: { value: { id: working.id, phase: "ended" } },
    });
    const planAgain = v.parse(located, await cli("locate", ["--hit", planHit.hit]));
    expect(planAgain.item).toEqual(openedPlan.item);
    expect(planAgain.position).toBe(openedPlan.position);
    expect(planAgain.page?.anchor).not.toBe(openedPlan.page?.anchor);
  });
}, 240000);

test("3. Coverage across pages", async () => {
  await threadFixture(async (a) =>
    threadFixture(async (b) => {
      const one = a.pairing.identity.id,
        two = b.pairing.identity.id;
      expect(one).not.toBe(two);
      const text = "quartz ledger";
      const seeded = Array.from(
        { length: 51 },
        (_, index) => "quartz-" + String(index).padStart(2, "0"),
      );
      await a.seed(
        seeded.flatMap((id) => [
          thread(id, a.pairing.projectId),
          message(id, "message-" + id, "the quartz ledger for " + id),
        ]),
      );
      await a.search({ kind: "pages" });
      const cli = cliFor(a);
      const first = v.parse(cliPage, await cli("search", ["--environment", one, "--text", text]));
      expect(first.hits).toHaveLength(50);
      expect(first.coverage).toBe("partial");
      if (!first.continuation) throw Error("Expected a continuation after 50 hits");
      // Another match commits after the first page. The continuation stays at its snapshot.
      await a.seed([
        thread("quartz-late", a.pairing.projectId),
        message("quartz-late", "message-quartz-late", "the quartz ledger arrived late"),
      ]);
      const rest = v.parse(
        cliPage,
        await cli("search", ["--environment", one, "--text", text, "--after", first.continuation]),
      );
      expect(rest.coverage).toBe("complete");
      expect(rest.continuation).toBeNull();
      same(
        [...first.hits, ...rest.hits].map((found) => found.locator?.viewingThreadId).sort(),
        seeded,
      );
      const completed = v.parse(
        v.array(v.custom<CompletedSearchPage>(() => true)),
        await a.search({ kind: "pages" }),
      );
      expect(completed.map((page) => [page.hits, page.coverage, page.next === null])).toEqual([
        [50, "partial", false],
        [1, "complete", true],
      ]);
      expect(completed[1]?.snapshot).toEqual(completed[0]?.snapshot);
      expect(completed[0]?.checked).toBeGreaterThanOrEqual(102);
      expect(completed[1]?.checked).toBe(0);

      // The second environment's reader is held before its known match is examined.
      const query = { kind: "threads" as const, text };
      await b.seed([thread("b-other", b.pairing.projectId)]);
      const held = v.parse(
        v.custom<IndexCoverage>(() => true),
        await b.search({ kind: "hold" }),
      );
      await b.seed([
        thread("b-old", b.pairing.projectId),
        message("b-old", "message-b-old", "an old quartz ledger line"),
      ]);
      const progress = new SearchProgress([one, two]);
      const read = async (connection: Awaited<ReturnType<Fixture["connect"]>>, id: typeof one) => {
        const next = progress.continuation(id);
        if (!next) throw Error("Nothing left to read from " + id);
        const page = v.parse(
          SearchPageSchema,
          searchPage(await connection.client.rpc("thread.search", { query, ...next })),
        );
        progress.page(id, page);
        return page;
      };
      const first1 = await a.connect("tablet", { minor: 2, timeline: true });
      let second = await b.connect("tablet", { minor: 2, timeline: true });
      const empty = await read(second, two);
      expect(empty.hits).toEqual([]);
      expect(empty.coverage).toBe("partial");
      expect(empty.next).not.toBeNull();
      expect(BigInt(held.covered)).toBeLessThan(BigInt(empty.snapshot.through));
      // Its route goes away while the first environment reads to its end.
      await second.close();
      progress.disconnected(two);
      while (progress.continuation(one)) await read(first1, one);
      expect(progress.environments().map((state) => state.status)).toEqual([
        "complete",
        "disconnected",
      ]);
      expect(progress.coverage).toBe("partial");
      expect(progress.hits().map(hitThread).sort()).toEqual([...seeded, "quartz-late"].sort());

      // The route returns and the reader is released up to its published coverage.
      second = await b.connect("tablet", { minor: 2, timeline: true });
      progress.reconnected(two);
      const released = v.parse(
        v.custom<IndexCoverage>(() => true),
        await b.search({ kind: "release" }),
      );
      expect(released.covered).toBe(released.head);
      while (progress.continuation(two)) await read(second, two);
      const pages = v.parse(
        v.array(v.custom<CompletedSearchPage>(() => true)),
        await b.search({ kind: "pages" }),
      );
      expect(pages.map((page) => [page.hits, page.coverage])).toEqual([
        [0, "partial"],
        [1, "complete"],
      ]);
      expect(pages[1]?.snapshot).toEqual(pages[0]?.snapshot);
      // Every environment reached the end of its snapshot. The result matches the seed.
      expect(progress.coverage).toBe("complete");
      expect(
        progress
          .hits()
          .map((found) => [
            found.kind === "timeline" ? found.locator.environmentId : found.environmentId,
            hitThread(found),
          ])
          .sort(),
      ).toEqual(
        [
          ...[...seeded, "quartz-late"].map((id) => [String(one), id]),
          [String(two), "b-old"],
        ].sort(),
      );
      await Promise.all([first1.close(), second.close()]);
    }),
  );
}, 240000);
