// Live cases 4; required groups ["1.", "2.", "3.", "4."]
// Live shell bash
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as v from "valibot";
import {
  MessageSchema,
  ObjectVersionSchema,
  ThreadIdSchema,
  TimelineItemIdSchema,
  keyString,
  type HistoryPage,
  type ThreadId,
  type ThreadPageQuery,
} from "@kraka/protocol";
import { threadFixture } from "../fixtures/common/thread-resume";
import { accepted } from "../fixtures/common/writer-fixture";
import type { connectReplica } from "../fixtures/common/thread-resume";
import type { startWriterFixture } from "../fixtures/common/writer-fixture";
import type { startPairedProject } from "../fixtures/common/paired-project";
import { commandId } from "../fixtures/common/paired-project";
import { message as seedMessage, round as seedRound } from "../fixtures/thread/todo";
import { hostRelease } from "../fixtures/common/installed";
import { installArtifact } from "../release/package-release";
import {
  formatThreadLink,
  parseThreadLink,
  scopeKey,
  type ThreadCache,
  type ThreadReplica,
} from "@kraka/client-runtime";
import { removeFixtureState } from "../fixtures/shared/replay-process";

type Fixture = {
  f: Awaited<ReturnType<typeof startWriterFixture>>;
  pairing: Awaited<ReturnType<typeof startPairedProject>>;
  threadId: ThreadId;
  connect(
    name: string,
    options?: Parameters<typeof connectReplica>[4],
  ): Promise<Awaited<ReturnType<typeof connectReplica>>>;
  control(command: object): Promise<void>;
  seed(rows: unknown[]): Promise<void>;
};

let installedCliDirectory: string;
let installedCli: string;

beforeAll(async () => {
  installedCliDirectory = await mkdtemp(join(tmpdir(), "kraka-s56-cli-"));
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
      `Installed kraka ${args[0]} ${child.signalCode ? `did not exit within 30000 ms (${child.signalCode})` : `failed with exit ${code}`}: ${stderr}`,
    );
  return JSON.parse(stdout);
}

function rootThread(threadId: string, projectId: string) {
  return {
    objectType: "thread",
    value: {
      id: threadId,
      projectId,
      worktreeId: null,
      title: threadId,
      lineage: { kind: "root" },
      version: "1",
    },
  };
}

function settledThread(threadId: string, projectId: string, at: number) {
  return {
    ...rootThread(threadId, projectId),
    value: {
      ...rootThread(threadId, projectId).value,
      lifecycle: { archivedAt: null, state: { kind: "settled", at, reason: "manual" } },
    },
  };
}

function message(threadId: ThreadId, id: string, text: string, roundId: string | null = null) {
  return v.parse(MessageSchema, {
    id,
    threadId,
    roundId,
    author: { kind: "person", id: "person-live" },
    text,
    references: [],
    attachments: [],
    version: "1",
  });
}

async function openThread(
  f: Fixture,
  profile: string,
  threadId: ThreadId,
  options: Parameters<typeof f.connect>[1] = { minor: 2, timeline: true },
) {
  const connection = await f.connect(profile, options),
    opened = await connection.client.open(threadId, null),
    receipt = await opened.receipt;
  if (receipt.kind !== "accepted")
    throw Error(`Thread subscription rejected: ${JSON.stringify(receipt)}`);
  await connection.until(() => opened.sub.state.status === "current", "thread snapshot installed");
  return { connection, opened };
}

async function readPage(
  client: ThreadReplica,
  query: ThreadPageQuery,
  continuation: string | null = null,
) {
  const receipt = await client.rpc("thread.readPage", { query, continuation });
  if (receipt.kind !== "accepted" || receipt.result.kind !== "threadPage")
    throw Error(receipt.kind === "rejected" ? receipt.failure.kind : "Thread page unavailable");
  return receipt.result.page;
}

function cachedThread(connection: { cache: { read(): ThreadCache } }, threadId: ThreadId) {
  const row = connection.cache.read().rows[keyString({ objectType: "thread", id: threadId })]?.row;
  if (row?.objectType !== "thread") throw Error("Thread is missing from the installed cache");
  return row.value;
}

test("1. archive, open a saved thread link, preserve history and restore across a subscribed device", async () => {
  await threadFixture(async (f) => {
    await f.start();
    await f.seed([
      { objectType: "message", value: seedMessage },
      { objectType: "round", value: seedRound },
    ]);
    const before = await f.f.client.readInputHistory(f.threadId),
      tablet = await openThread(f, "tablet", f.threadId),
      owner = await f.connect("owner-list", { minor: 2, timeline: true }),
      list = await owner.client.openList(f.pairing.projectId, null);
    if ((await list.receipt).kind !== "accepted") throw Error("Project list subscription rejected");
    await owner.until(() => list.sub.state.status === "current", "initial project list installed");
    const original = cachedThread(tablet.connection, f.threadId),
      archived = await tablet.connection.client.rpc("thread.changeLifecycle", {
        threadId: f.threadId,
        baseVersion: original.version,
        change: { kind: "archive" },
      });
    if (archived.kind !== "accepted") throw Error("Thread archive rejected");
    await owner.until(() => {
      const cursor = list.sub.state.installed;
      return (
        !!cursor &&
        !owner.cache.read().scopes[scopeKey(cursor)]?.listRows?.[JSON.stringify(f.threadId)]
      );
    }, "archived project list update");
    const archivedPage = await readPage(tablet.connection.client, {
      kind: "archived",
      projectId: f.pairing.projectId,
    });
    const row = archivedPage.rows.find(({ summary }) => summary.threadId === f.threadId);
    if (!row) throw Error("Archived thread is missing");
    const link = formatThreadLink({
      environmentId: f.pairing.identity.id,
      threadId: f.threadId,
    });
    expect(parseThreadLink(link)).toEqual({
      environmentId: f.pairing.identity.id,
      threadId: f.threadId,
    });
    expect(row.summary.threadId).toBe(f.threadId);
    expect(row.summary.lifecycle.archivedAt).not.toBeNull();

    const cliIdentity = f.pairing.clients[0]?.principal.id;
    if (!cliIdentity) throw Error("Missing CLI device registration");
    const cliDirectory = join(f.pairing.stateDir, "device-0"),
      archivedList = await runInstalledCli([
        "threads",
        "list",
        "--environment",
        f.pairing.identity.id,
        "--endpoint",
        f.f.endpoint,
        "--device-dir",
        cliDirectory,
        "--project",
        f.pairing.projectId,
        "--scope",
        "archived",
      ]);
    const cliRow = archivedList.rows.find(
      (item: { summary: { threadId: string } }) => item.summary.threadId === f.threadId,
    );
    expect(cliRow?.link).toBe(link);

    const openedLink = parseThreadLink(link),
      openedViaCli = await runInstalledCli([
        "threads",
        "open",
        link,
        "--endpoint",
        f.f.endpoint,
        "--device-dir",
        cliDirectory,
      ]),
      linked = await openThread(f, "owner-link", openedLink.threadId),
      head = linked.opened.sub.state.installed;
    expect(openedViaCli.thread.id).toBe(f.threadId);
    if (!head) throw Error("Thread link did not install a verified head");
    const history = await linked.connection.client.history(head, null, () => true),
      visible = linked.connection.cache.read().rows,
      messageIds = Object.values(visible).flatMap(({ row }) =>
        row?.objectType === "message" && row.value.threadId === f.threadId ? [row.value.id] : [],
      ),
      roundCount = Object.values(visible).filter(
        ({ row }) => row?.objectType === "round" && row.value.threadId === f.threadId,
      ).length;
    const firstMessage = before.messages[0];
    if (!firstMessage) throw Error("Expected a source message");
    expect(messageIds).toContain(firstMessage.id);
    expect(roundCount).toBe(before.rounds.length);
    expect(history.threadId).toBe(f.threadId);

    const restored = await runInstalledCli([
      "threads",
      "restore",
      "--thread",
      f.threadId,
      "--environment",
      f.pairing.identity.id,
      "--endpoint",
      f.f.endpoint,
      "--device-dir",
      cliDirectory,
    ]);
    expect(restored.kind).toBe("accepted");
    await owner.until(() => {
      const latest = list.sub.state.installed;
      if (!latest) return false;
      return !!owner.cache.read().scopes[scopeKey(latest)]?.listRows?.[JSON.stringify(f.threadId)];
    }, "restored thread entered the other device's list");
    const activePage = await readPage(owner.client, {
      kind: "recent",
      projectId: f.pairing.projectId,
    });
    expect(activePage.rows.some(({ summary }) => summary.threadId === f.threadId)).toBe(true);
    await Promise.all([tablet.connection.close(), linked.connection.close(), owner.close()]);
  });
}, 60000);

test("2. a fixed older-settled snapshot keeps cutoff ties and excludes another project", async () => {
  await threadFixture(async (f) => {
    const rows = [];
    for (let index = 0; index < 24; index++)
      rows.push(settledThread(`new-${index}`, f.pairing.projectId, 124 - index));
    for (const id of ["tie-a", "tie-b", "tie-c"])
      rows.push(settledThread(id, f.pairing.projectId, 100));
    for (let index = 0; index < 30; index++)
      rows.push(settledThread(`older-${index}`, f.pairing.projectId, 99 - index));
    rows.push(rootThread("settle-now", f.pairing.projectId));
    rows.push(settledThread("foreign-project", "other-project", 500));
    await f.seed(rows);
    const tablet = await f.connect("tablet", { minor: 2, timeline: true }),
      owner = await f.connect("owner-snapshot", { minor: 2, timeline: true }),
      query = { kind: "settled" as const, projectId: f.pairing.projectId },
      first = await readPage(tablet.client, query);
    expect(first.rows).toHaveLength(25);
    if (!first.next) throw Error("Expected another older settlement page");
    const changed = await owner.client.rpc("thread.changeLifecycle", {
      threadId: v.parse(ThreadIdSchema, "settle-now"),
      baseVersion: v.parse(ObjectVersionSchema, "1"),
      change: { kind: "settle" },
    });
    if (changed.kind !== "accepted") throw Error("Settlement rejected");
    const second = await readPage(tablet.client, query, first.next),
      previousSnapshotIds = [
        ...first.rows.map(({ summary }) => String(summary.threadId)),
        ...second.rows.map(({ summary }) => String(summary.threadId)),
      ];
    expect(previousSnapshotIds).toHaveLength(30);
    expect(new Set(previousSnapshotIds).size).toBe(30);
    expect(previousSnapshotIds).not.toContain("tie-a");
    const fresh = await readPage(tablet.client, query);
    expect(fresh.rows.map(({ summary }) => String(summary.threadId))).toContain("tie-a");
    expect(JSON.stringify(fresh.rows)).not.toContain("foreign-project");
    const freshSettledIds = new Set(fresh.rows.map(({ summary }) => String(summary.threadId)));
    let freshSettledPage = fresh;
    while (freshSettledPage.next) {
      freshSettledPage = await readPage(tablet.client, query, freshSettledPage.next);
      for (const { summary } of freshSettledPage.rows)
        freshSettledIds.add(String(summary.threadId));
    }
    expect([...freshSettledIds].filter((id) => id.startsWith("tie-")).sort()).toEqual([
      "tie-a",
      "tie-b",
      "tie-c",
    ]);
    expect([...freshSettledIds].filter((id) => id.startsWith("older-")).length).toBe(30);
    const recentIds = new Set<string>();
    let recent = await readPage(tablet.client, {
      kind: "recent",
      projectId: f.pairing.projectId,
    });
    for (;;) {
      for (const { summary } of recent.rows) recentIds.add(String(summary.threadId));
      if (!recent.next) break;
      recent = await readPage(
        tablet.client,
        { kind: "recent", projectId: f.pairing.projectId },
        recent.next,
      );
    }
    expect(recentIds.size).toBe(25);
    expect(recentIds.has("foreign-project")).toBe(false);
    expect(recentIds.has("settle-now")).toBe(true);
    await Promise.all([tablet.close(), owner.close()]);
  });
}, 60000);

test("3. related pages find a fork and an idle child while inherited history stops at the fork point", async () => {
  await threadFixture(async (f) => {
    await f.start();
    const started = accepted((await f.f.send()).receipt, "threadStarted");
    await f.f.client.subscribedRounds(started.threadId, (rounds) =>
      rounds.some((round) => round.attempt.phase.kind === "finished"),
    );
    const before = await f.f.client.readInputHistory(started.threadId),
      parentClient = await openThread(f, "owner-parent", started.threadId),
      completed = before.rounds.find((round) => round.attempt.phase.kind === "finished");
    if (!completed) throw Error("Expected a completed source round");
    const forked = await parentClient.connection.client.rpc("thread.fork", {
      sourceThreadId: started.threadId,
      sourceRoundId: completed.id,
    });
    if (forked.kind !== "accepted" || forked.result.kind !== "threadForked")
      throw Error("Source round fork rejected");
    const childId = forked.result.fork.targetThreadId,
      lateMessageId = "message-after-fork";
    await f.seed([
      {
        objectType: "thread",
        value: {
          id: "idle-child",
          projectId: f.f.project.id,
          worktreeId: null,
          title: "Idle child",
          lineage: { kind: "child", parentThreadId: started.threadId },
          version: "1",
        },
      },
      {
        objectType: "message",
        value: message(started.threadId, lateMessageId, "after fork", completed.id),
      },
      {
        objectType: "thread",
        value: {
          id: "cli-idle-child",
          projectId: f.f.project.id,
          worktreeId: null,
          title: "CLI idle child",
          lineage: { kind: "child", parentThreadId: f.threadId },
          version: "1",
        },
      },
    ]);
    const children = await readPage(parentClient.connection.client, {
      kind: "related",
      threadId: started.threadId,
    });
    expect(children.rows.map(({ summary }) => String(summary.threadId))).toContain(String(childId));
    expect(children.rows.map(({ summary }) => String(summary.threadId))).toContain("idle-child");
    const forkRow = children.rows.find(({ summary }) => summary.threadId === childId);
    expect(forkRow?.lineage).toMatchObject({ sourceRoundId: completed.id });
    const cliDirectory = join(f.pairing.stateDir, "device-0");
    const cliRelated = await runInstalledCli([
      "threads",
      "related",
      "--thread",
      f.threadId,
      "--environment",
      f.pairing.identity.id,
      "--endpoint",
      f.f.endpoint,
      "--device-dir",
      cliDirectory,
    ]);
    expect(Array.isArray(cliRelated.rows)).toBe(true);
    const cliHistory = await runInstalledCli([
      "threads",
      "history",
      "--thread",
      f.threadId,
      "--kind",
      "messages",
      "--environment",
      f.pairing.identity.id,
      "--endpoint",
      f.f.endpoint,
      "--device-dir",
      cliDirectory,
    ]);
    expect(cliHistory.kind).toBe("historyPage");
    const parentPage = await readPage(parentClient.connection.client, {
      kind: "related",
      threadId: childId,
    });
    expect(parentPage.rows.map(({ summary }) => String(summary.threadId))).toContain(
      String(started.threadId),
    );
    const linked = await openThread(f, "owner-child", childId),
      inheritedMessages = Object.values(linked.connection.cache.read().rows).flatMap(({ row }) =>
        row?.objectType === "message" && row.value.threadId === started.threadId
          ? [row.value.id]
          : [],
      );
    const firstMessage = before.messages[0];
    if (!firstMessage) throw Error("Expected an inherited source message");
    expect(inheritedMessages).toContain(firstMessage.id);
    expect(inheritedMessages).not.toContain(lateMessageId);
    const after = await f.f.client.readInputHistory(started.threadId);
    const sourceIds = new Set(after.messages.map(({ id }) => String(id)));
    for (const source of before.messages) expect(sourceIds.has(String(source.id))).toBe(true);
    expect(sourceIds.has(lateMessageId)).toBe(true);
    await Promise.all([parentClient.connection.close(), linked.connection.close()]);
  });
}, 60000);

test("4. activity updates keep their position, isolate reused call IDs and preserve old-client messages", async () => {
  await threadFixture(async (f) => {
    await f.start();
    const started = accepted((await f.f.send()).receipt, "threadStarted"),
      threadId = started.threadId,
      sourceRoundId = started.roundId;
    await f.f.client.subscribedRounds(threadId, (rounds) =>
      rounds.some((round) => round.id === sourceRoundId && round.attempt.phase.kind === "finished"),
    );
    const initialMessages = Array.from({ length: 81 }, (_, index) =>
      message(threadId, `old-message-${index}`, `message ${index}`, sourceRoundId),
    );
    await f.control({
      activity: {
        threadId,
        roundId: sourceRoundId,
        instanceId: "slice56-fixture",
        nativeSessionId: "slice56-session",
        epoch: 1,
        eventId: "event-start",
        callId: "native-call",
        attemptId: "slice56-attempt",
        nativeRootTurnId: "slice56-root",
        phase: "started",
        inputJson: JSON.stringify({ command: "printf amber" }),
        outputText: null,
        exitCode: null,
        at: 10,
      },
    });
    await f.seed(initialMessages.map((value) => ({ objectType: "message", value })));
    const source = await openThread(f, "owner-source", threadId),
      forked = await source.connection.client.rpc("thread.fork", {
        sourceThreadId: threadId,
        sourceRoundId,
      });
    if (forked.kind !== "accepted" || forked.result.kind !== "threadForked")
      throw Error(`Source round fork rejected: ${JSON.stringify(forked)}`);
    const childId = forked.result.fork.targetThreadId,
      captured = Promise.withResolvers<HistoryPage>(),
      release = Promise.withResolvers<void>();
    const reader = await f.connect("owner-held", {
      minor: 2,
      timeline: true,
      holdHistoryPage(page) {
        if (
          page.rows.some(
            (row) =>
              row.objectType === "timelineItem" &&
              row.value.kind === "toolActivity" &&
              row.value.source.instanceId === "slice56-fixture" &&
              row.value.source.callId === "native-call",
          )
        ) {
          captured.resolve(page);
          return release.promise;
        }
        return Promise.resolve();
      },
    });
    let pendingHistory: Promise<HistoryPage> | undefined,
      activityId: string | null = null,
      activityPosition: string | null = null;
    try {
      const opened = await reader.client.open(childId, null);
      if ((await opened.receipt).kind !== "accepted")
        throw Error("Fork thread subscription rejected");
      await reader.until(() => opened.sub.state.status === "current", "fork snapshot installed");
      const head = opened.sub.state.installed;
      if (!head) throw Error("Missing installed fork head");
      let anchor: HistoryPage["olderAnchor"] = null;
      let oldPage: HistoryPage;
      for (;;) {
        pendingHistory = reader.client.history(
          head,
          anchor,
          (row) => row.objectType !== "timelineItem" || row.value.threadId === threadId,
        );
        const page = await Promise.race([
          pendingHistory.then((value) => ({ kind: "page" as const, value })),
          captured.promise.then((value) => ({ kind: "held" as const, value })),
        ]);
        if (page.kind === "held") {
          oldPage = page.value;
          break;
        }
        if (!page.value.olderAnchor) throw Error("The old activity page was not present");
        anchor = page.value.olderAnchor;
      }
      const oldItem = oldPage.rows.find(
        (row) =>
          row.objectType === "timelineItem" &&
          row.value.kind === "toolActivity" &&
          row.value.source.instanceId === "slice56-fixture" &&
          row.value.source.callId === "native-call",
      );
      if (oldItem?.objectType !== "timelineItem" || oldItem.value.kind !== "toolActivity")
        throw Error("Held page is missing the started activity");
      const item = oldItem.value;
      activityId = String(item.id);
      activityPosition = String(item.createdPosition);
      expect(String(item.version)).toBe("1");
      expect(item.threadId).toBe(threadId);
      expect(String(item.source.callId)).toBe("native-call");
      await f.control({
        activity: {
          threadId,
          roundId: sourceRoundId,
          instanceId: "slice56-fixture",
          nativeSessionId: "slice56-session",
          epoch: 1,
          eventId: "event-end",
          callId: "native-call",
          attemptId: "slice56-attempt",
          nativeRootTurnId: "slice56-root",
          phase: "ended",
          inputJson: null,
          outputText: "finished",
          exitCode: 0,
          at: 20,
        },
      });
      await reader.until(() => {
        const row =
          reader.cache.read().rows[
            keyString({ objectType: "timelineItem", threadId, id: item.id })
          ];
        return row?.version === "2";
      }, "ended activity installed");
      release.resolve();
      await pendingHistory;
      pendingHistory = undefined;
      const saved =
        reader.cache.read().rows[keyString({ objectType: "timelineItem", threadId, id: item.id })];
      expect(String(saved?.version)).toBe("2");
      const savedItem = saved?.row;
      if (savedItem?.objectType !== "timelineItem" || savedItem.value.kind !== "toolActivity")
        throw Error("Completed activity is missing from the installed cache");
      expect(savedItem.value.phase).toBe("ended");
      expect(savedItem.value.source).toEqual(item.source);
      expect(savedItem.value.outputSummary).toBe("finished");
      expect(savedItem.value.createdPosition).toBe(item.createdPosition);
      const repeated = await reader.client.history(head, oldPage.anchor, () => true),
        repeatedItem = repeated.rows.find(
          (row) =>
            row.objectType === "timelineItem" &&
            row.value.kind === "toolActivity" &&
            row.value.id === item.id,
        );
      if (repeatedItem?.objectType !== "timelineItem" || repeatedItem.value.kind !== "toolActivity")
        throw Error("Repeated page is missing the tool activity");
      expect(repeatedItem.value.phase).toBe("ended");
      expect(repeatedItem.value.createdPosition).toBe(item.createdPosition);
    } finally {
      release.resolve();
      await pendingHistory?.catch(() => {});
      await reader.close();
      await source.connection.close();
    }

    const otherThread = v.parse(ThreadIdSchema, "other-source");
    await f.seed([rootThread(otherThread, f.f.project.id)]);
    await f.control({
      activity: {
        threadId: otherThread,
        instanceId: "slice56-fixture",
        nativeSessionId: "slice56-session",
        epoch: 1,
        eventId: "event-other",
        callId: "native-call",
        attemptId: "slice56-other-attempt",
        nativeRootTurnId: "slice56-other-root",
        phase: "started",
        inputJson: null,
        outputText: null,
        exitCode: null,
        at: 30,
      },
    });
    const other = await openThread(f, "owner-other-source", otherThread),
      otherActivity = Object.values(other.connection.cache.read().rows).find(
        ({ row }) => row?.objectType === "timelineItem" && row.value.kind === "toolActivity",
      )?.row;
    expect(otherActivity?.objectType).toBe("timelineItem");
    await other.connection.close();

    const tablet = f.pairing.clients[0];
    if (!tablet) throw Error("Missing second client");
    const grant = await f.pairing.owner.request({
      method: "access.grant",
      commandId: commandId(),
      payload: {
        target: { kind: "thread", threadId: childId },
        principalId: tablet.principal.id,
        permission: "thread.view",
        modeCeiling: "ask",
        inheritance: "targetOnly",
      },
    });
    if (grant.kind !== "accepted") throw Error("Could not authorize the second client's fork read");
    const sourceGrant = await f.pairing.owner.request({
      method: "access.grant",
      commandId: commandId(),
      payload: {
        target: { kind: "thread", threadId },
        principalId: tablet.principal.id,
        permission: "thread.view",
        modeCeiling: "ask",
        inheritance: "targetOnly",
      },
    });
    if (sourceGrant.kind !== "accepted")
      throw Error("Could not authorize the second client's source history read");
    const reopened = await openThread(f, "tablet", childId),
      reopenedHead = reopened.opened.sub.state.installed;
    if (!reopenedHead) throw Error("Reopened fork has no verified head");
    let reopenedAnchor: HistoryPage["olderAnchor"] = null,
      reopenedItem: HistoryPage["rows"][number] | undefined;
    do {
      const page = await reopened.connection.client.history(
        reopenedHead,
        reopenedAnchor,
        (row) => row.objectType !== "timelineItem" || row.value.threadId === threadId,
      );
      reopenedItem = page.rows.find(
        (row) => row.objectType === "timelineItem" && String(row.value.id) === activityId,
      );
      reopenedAnchor = page.olderAnchor;
    } while (!reopenedItem && reopenedAnchor);
    if (reopenedItem?.objectType !== "timelineItem" || reopenedItem.value.kind !== "toolActivity")
      throw Error(
        `Reopened fork history is missing the source activity: ${JSON.stringify(reopened.connection.cache.read().history)}`,
      );
    expect(reopenedItem.value.phase).toBe("ended");
    expect(String(reopenedItem.value.createdPosition)).toBe(activityPosition);
    const legacy = await openThread(f, "tablet-old", childId, { minor: 2, timeline: false });
    const unsupported = await legacy.connection.client.readActivity({
      threadId,
      itemId: v.parse(TimelineItemIdSchema, activityId),
      expectedVersion: v.parse(ObjectVersionSchema, "2"),
      onVersion() {},
    });
    expect(unsupported.kind).toBe("unsupported");
    const legacyHead = legacy.opened.sub.state.installed;
    if (!legacyHead) throw Error("Legacy client has no installed thread head");
    const legacyHistory = await legacy.connection.client.history(legacyHead, null, () => true);
    expect(legacyHistory.rows.some((row) => row.objectType === "message")).toBe(true);
    await Promise.all([reopened.connection.close(), legacy.connection.close()]);
  });
}, 60000);
