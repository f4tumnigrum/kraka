// Live cases 3; exact names [
//   "1. Two capability profiles (J-6.2, J-6.5)",
//   "2. Rejection before native dispatch (S-EXEC-003, S-EXEC-027)",
//   "3. Negotiated compact and ordinary clear"
// ]
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentIdSchema,
  CAPABILITY_IDS,
  type AttachmentReference,
  type NativeSessionSource,
  type Round,
  type ThreadId,
} from "@kraka/protocol";
import {
  acpInstances,
  buildAcpPeer,
  openAcpSessionActions,
  type AcpSessionActions,
} from "../fixtures/acp/acp-session-actions";
import { authenticationMarker, manualCompact, type AcpProfile } from "../fixtures/acp/acp-profiles";
import { commandId } from "../fixtures/shared/command-id";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { frozenDelivery } from "@kraka/environment";

let root: string, peer: string;
beforeAll(async () => {
  expect(Bun.version).toBe("1.4.5");
  root = await mkdtemp(join(tmpdir(), "kraka-s47-peer-"));
  peer = await buildAcpPeer(root);
}, 180_000);
afterAll(async () => {
  if (root) await removeFixtureState(root);
}, 60_000);

/** Each case runs in a state directory, project and pair of signed clients of its own. */
async function live(body: (f: AcpSessionActions) => Promise<void>) {
  const fixture = await openAcpSessionActions(peer);
  try {
    await body(fixture);
  } finally {
    await fixture.close();
  }
}
const png = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2kAAAAASUVORK5CYII=",
    "base64",
  ),
);
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const content = (text: string, attachments: AttachmentReference[] = []) => ({
  text,
  references: [],
  attachments,
});
async function refresh(f: AcpSessionActions, profile: AcpProfile) {
  return f.rpc(
    0,
    "executor.refresh",
    { projectId: f.projectId, instanceId: acpInstances[profile] },
    "executorRefreshed",
  );
}
async function start(f: AcpSessionActions, profile: AcpProfile, input: ReturnType<typeof content>) {
  const started = await f.rpc(
    0,
    "thread.start",
    { projectId: f.projectId, instanceId: acpInstances[profile], worktreeId: null, content: input },
    "threadStarted",
  );
  await f.follow(0, started.threadId);
  await f.follow(1, started.threadId);
  return started;
}
function finished(round: Round) {
  const phase = round.attempt.phase;
  if (phase.kind !== "finished") throw Error("Round did not finish");
  return phase;
}
const messages = (f: AcpSessionActions, threadId: ThreadId) =>
  f
    .rows(1)
    .flatMap((row) =>
      row.objectType === "message" && row.value.threadId === threadId ? [row] : [],
    )
    .map((row) => [row.value.author.kind, row.value.text]);
const listWire = v.object({ params: v.object({ cursor: v.optional(v.string()) }) });
const promptText = v.object({ type: v.literal("text"), text: v.string() });
const imageBlock = v.object({ type: v.literal("image"), mimeType: v.string(), data: v.string() });
const frozen = v.object({
  parts: v.array(v.object({ kind: v.string(), carrier: v.looseObject({ kind: v.string() }) })),
});

test(
  "1. Two capability profiles (J-6.2, J-6.5)",
  () =>
    live(async (f) => {
      const { control } = f;
      const a = await refresh(f, "profile-a"),
        b = await refresh(f, "profile-b");
      // Each instance publishes its own catalog, readiness, modes and all 46 operations.
      for (const refreshed of [a, b]) {
        expect(refreshed.models?.models.map((m) => [m.id, m.isDefault])).toEqual([
          ["default", true],
        ]);
        expect(refreshed.readiness.authenticated).toEqual({ state: "unknown", verifiedAt: null });
        expect(refreshed.readiness.operation.state).toBe("yes");
        expect(refreshed.sessionPolicy).toEqual({
          supportedModes: ["ask"],
          enforcement: "adapter",
        });
        expect(Object.keys(refreshed.snapshot?.matrix ?? {})).toEqual([...CAPABILITY_IDS]);
        for (const row of Object.values(refreshed.snapshot?.matrix ?? {}))
          if (row.kind !== "native") expect(row.reason.length).toBeGreaterThan(20);
      }
      const rows = ["readHistory", "submitImageInput", "compactContext", "provideTools"] as const;
      expect(rows.map((row) => a.snapshot?.matrix[row].kind)).toEqual(Array(4).fill("native"));
      expect(rows.map((row) => b.snapshot?.matrix[row].kind)).toEqual([
        "unsupported",
        "unsupported",
        "unsupported",
        "native",
      ]);
      expect(a.snapshot?.matrix.resumeSessionAfterHostRestart.kind).toBe("substitute");
      expect(b.snapshot?.matrix.resumeSessionAfterHostRestart.kind).toBe("unsupported");

      // A lists one session per page, loads it, and never answers the permission item it replays.
      const saved = "profile-a-saved";
      control.seed(
        "profile-a",
        saved,
        f.directory,
        [
          { id: "u1", role: "user", text: "Name the moss." },
          { id: "a1", role: "assistant", text: "Sphagnum." },
        ],
        [
          control.update(saved, {
            sessionUpdate: "tool_call",
            toolCallId: "old-tool",
            status: "completed",
            title: "printf moss",
          }),
          {
            jsonrpc: "2.0",
            id: 91,
            method: "session/request_permission",
            params: {
              sessionId: saved,
              toolCall: { toolCallId: "old-tool", kind: "execute" },
              options: [{ optionId: "once", kind: "allow_once", name: "Allow" }],
            },
          },
        ],
      );
      control.seed("profile-a", "profile-a-other", f.directory, [
        { id: "u1", role: "user", text: "Another session." },
      ]);
      const listPage = (cursor: string | null) =>
        f.rpc(
          0,
          "executor.listNativeSessions",
          { projectId: f.projectId, instanceId: acpInstances["profile-a"], cursor },
          "nativeSessionsListed",
        );
      const sources: NativeSessionSource[] = [];
      const cursors: (string | null)[] = [null];
      for (const cursor of cursors) {
        const { listing } = await listPage(cursor);
        if (listing.kind !== "available") throw Error(listing.reason);
        sources.push(...listing.sessions.map((row) => row.source));
        if (listing.next !== null && cursors.length < 4) cursors.push(listing.next);
      }
      // The peer gives one row per page, so the second session needed the first page's cursor.
      expect(
        control
          .requests("profile-a", "session/list")
          .map((e) => v.parse(listWire, e.wire).params.cursor ?? null),
      ).toEqual([null, "1"]);
      expect(sources.map((source) => String(source.nativeSessionId))).toEqual([
        saved,
        "profile-a-other",
      ]);
      const source = sources[0];
      if (!source) throw Error("Missing listed session");
      const imported = await f.rpc(
        0,
        "executor.importNativeSession",
        { projectId: f.projectId, source, expectedBinding: null },
        "nativeSessionImported",
      );
      expect(imported).toMatchObject({ family: "acp", imported: 2, skipped: 0 });
      // The peer loads sessions, so the imported one can be continued natively.
      expect(imported.continuation.choice).toEqual({
        kind: "nativeResume",
        nativeSessionId: source.nativeSessionId,
      });
      expect(control.count("profile-a", "session/load")).toBe(1);
      expect(control.count("profile-a", "session/prompt")).toBe(0);
      // The replayed request was refused on the wire and opened nothing for a device.
      expect(control.requests("profile-a", "reply").map((e) => e.wire)).toContainEqual(
        expect.objectContaining({ id: 91, error: expect.objectContaining({ code: -32601 }) }),
      );
      expect(f.rows(0).some((row) => row.objectType === "todoRequest")).toBe(false);

      // A claimed image reaches A as the bytes that were uploaded.
      control.hold("profile-a", "session/prompt");
      const attachmentId = v.parse(AttachmentIdSchema, crypto.randomUUID());
      const uploaded = await f.replica(0).client.uploadAttachment({
        attachmentId,
        target: { kind: "project", projectId: f.projectId },
        mediaType: "image/png",
        bytes: png,
      });
      expect(uploaded.digest).toBe(sha256(png));
      const shown = await start(
        f,
        "profile-a",
        content("Describe this picture.", [uploaded.reference]),
      );
      const held = await control.arrived("profile-a", "session/prompt");
      const sent = control.prompts.find((p) => p.peer === held.peer);
      expect(v.parse(promptText, sent?.blocks[0]).text).toBe("Describe this picture.");
      const image = v.parse(imageBlock, sent?.blocks[1]);
      expect(image.mimeType).toBe("image/png");
      expect(sha256(Uint8Array.from(Buffer.from(image.data, "base64")))).toBe(uploaded.digest);
      expect(sent?.blocks).toHaveLength(2);
      // The delivery records the carrier that was actually used.
      const delivery = f.round(0, shown.roundId)?.attempt.deliveryId;
      if (!delivery) throw Error("Missing delivery");
      expect(v.parse(frozen, frozenDelivery(f.store, delivery)).parts).toEqual([
        {
          kind: "attachment",
          carrier: { kind: "bytes", digest: uploaded.digest, byteLength: png.length },
        },
      ]);
      // While the round runs, the peer's own tool server lists and calls the environment's tools.
      const tools = await control.tools(held.peer);
      expect(tools).toContain("inspectCheckout");
      const inspected = await control.callTool(
        held.peer,
        "inspectCheckout",
        { threadId: shown.threadId },
        commandId(),
      );
      expect(inspected).toMatchObject({
        isError: false,
        structuredContent: { kind: "accepted", result: { kind: "checkoutObserved" } },
      });
      // Another thread is outside this attempt's grant.
      expect(
        await control.callTool(
          held.peer,
          "inspectCheckout",
          { threadId: imported.threadId },
          commandId(),
        ),
      ).toMatchObject({ isError: true, structuredContent: { kind: "rejected" } });
      control.finishPrompt(held, "A single pixel.");
      finished(await f.phase(0, shown.roundId, "finished"));
      control.unhold("profile-a", "session/prompt");

      // B explains each unavailable action before any native request for it.
      const unavailable = await f.rpc(
        0,
        "executor.listNativeSessions",
        { projectId: f.projectId, instanceId: acpInstances["profile-b"], cursor: null },
        "nativeSessionsListed",
      );
      expect(unavailable.listing).toMatchObject({
        kind: "unavailable",
        reason: expect.any(String),
      });
      expect(b.snapshot?.matrix.readHistory).toMatchObject({
        kind: "unsupported",
        reason: expect.stringContaining("session/list"),
      });
      expect(b.snapshot?.matrix.submitImageInput).toMatchObject({
        kind: "unsupported",
        reason: expect.stringContaining("promptCapabilities.image"),
      });
      const second = await f.replica(0).client.uploadAttachment({
        attachmentId: v.parse(AttachmentIdSchema, crypto.randomUUID()),
        target: { kind: "project", projectId: f.projectId },
        mediaType: "image/png",
        bytes: png,
      });
      const refused = await start(
        f,
        "profile-b",
        content("Describe this picture.", [second.reference]),
      );
      const round = await f.phase(0, refused.roundId, "notDelivered");
      expect(round.attempt.phase).toMatchObject({
        kind: "notDelivered",
        reason: expect.stringMatching(/carrier|image/i),
      });
      // The session opened, and nothing truncated was written into it.
      expect(control.count("profile-b", "session/new")).toBe(1);
      for (const method of ["session/prompt", "session/list", "session/load", "session/resume"])
        expect(control.count("profile-b", method)).toBe(0);
    }),
  180_000,
);

test(
  "2. Rejection before native dispatch (S-EXEC-003, S-EXEC-027)",
  () =>
    live(async (f) => {
      const { control } = f;
      const b = await refresh(f, "profile-b");
      // The capability is read first, and it says why.
      expect(b.snapshot?.matrix.rollbackRounds).toMatchObject({
        kind: "unsupported",
        reason: expect.stringContaining("rollback"),
      });
      const first = await start(f, "profile-b", content("Print the sample label."));
      const phase = finished(await f.phase(0, first.roundId, "finished"));
      const before = control.ledger.items.length;
      expect(
        await f.receipt(0, "checkpoint.rollbackDialogue", {
          threadId: first.threadId,
          roundId: first.roundId,
          attemptId: first.attemptId,
          worktreeId: null,
          nativeSessionId: phase.root.sessionId,
          nativeRootTurnId: phase.root.id,
          boundary: "before",
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "unsupported" } });
      // The refusal reached no peer.
      expect(control.ledger.items.slice(before).filter((e) => e.kind !== "eof")).toEqual([]);
      expect(control.ledger.items.filter((e) => /rollback|rewind|revert/i.test(e.kind))).toEqual(
        [],
      );

      // A separate prompt meets an authentication error that carries a private marker.
      const denied = await start(f, "profile-b", content("sign-in required"));
      const round = await f.phase(0, denied.roundId, "endedEarly");
      expect(round.attempt.phase).toMatchObject({
        reason: "failed",
        failure: {
          kind: "authentication",
          message: expect.stringMatching(/sign in.*executor settings.*CLI.*application.*retry/i),
        },
      });
      expect(
        control.requests("profile-b", "reply").length +
          control.requests("profile-b", "session/prompt").length,
      ).toBeGreaterThan(0);
      for (const index of [0, 1] as const)
        expect(JSON.stringify([f.rows(index), f.replica(index).messages])).not.toContain(
          authenticationMarker,
        );
    }),
  180_000,
);

test(
  "3. Negotiated compact and ordinary clear",
  () =>
    live(async (f) => {
      const { control } = f;
      const a = await refresh(f, "profile-a"),
        b = await refresh(f, "profile-b");
      // B: the reason is published, and a request is refused before any native write.
      expect(b.snapshot?.matrix.compactContext).toMatchObject({
        kind: "unsupported",
        reason: expect.stringContaining("manual compaction"),
      });
      control.hold("profile-b", "session/prompt");
      const baseline = await start(f, "profile-b", content("Summarize the last reading."));
      const baselinePrompt = await control.arrived("profile-b", "session/prompt");
      expect(
        await f.receipt(0, "thread.compact", { threadId: baseline.threadId, instructions: null }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "unsupported" } });
      expect(control.count("profile-b", manualCompact)).toBe(0);
      expect(f.replica(0).cache.read().contextOperations ?? {}).toEqual({});
      control.finishPrompt(baselinePrompt);
      const baselineEnd = finished(await f.phase(0, baseline.roundId, "finished"));
      control.unhold("profile-b", "session/prompt");

      // A: the manual extension is sent once, and its caller disconnects before any result.
      expect(a.snapshot?.matrix.compactContext).toEqual({ kind: "native" });
      control.hold("profile-a", "session/prompt");
      control.hold("profile-a", manualCompact);
      const capable = await start(f, "profile-a", content("Summarize the last reading."));
      const capablePrompt = await control.arrived("profile-a", "session/prompt");
      // Instructions the extension does not take are refused before any write.
      const instructed = await f.rpc(
        0,
        "thread.compact",
        { threadId: capable.threadId, instructions: "Keep the dates." },
        "contextOperation",
      );
      expect(
        await f.installed(0, capable.threadId, instructed.operation.deliveryId, "failed", "2"),
      ).toMatchObject({ state: { kind: "failed", reason: "unsupported" } });
      expect(control.count("profile-a", manualCompact)).toBe(0);
      const accepted = await f.rpc(
        0,
        "thread.compact",
        { threadId: capable.threadId, instructions: null },
        "contextOperation",
      );
      expect(accepted.operation).toMatchObject({
        action: "compact",
        threadId: capable.threadId,
        version: "1",
        state: { kind: "accepted" },
      });
      const { deliveryId } = accepted.operation;
      const acceptedAt = accepted.operation.state.acceptedAt;
      const request = await control.arrived("profile-a", manualCompact);
      expect(request.wire).toMatchObject({
        method: manualCompact,
        params: { compactionId: deliveryId, instructions: null },
      });
      await f.replica(0).close();
      // The other client reads the same delivery as unknown once the wait for a result ends.
      expect(await f.installed(1, capable.threadId, deliveryId, "unknown", "2")).toMatchObject({
        deliveryId,
        state: { kind: "unknown", acceptedAt },
      });
      // The checked-in automatic compaction is session activity. It cannot settle the operation.
      const sessionId = String(f.round(1, capable.roundId)?.executor?.nativeSessionId);
      const automatic = control.automaticCompaction(request, sessionId);
      expect(automatic).toHaveLength(2);
      // A marker behind the automatic notices shows when the daemon has read past them.
      control.dropCompact(request);
      control.proveCompact(request, "Kept the dates.", 2);
      const settled = await f.installed(1, capable.threadId, deliveryId, "completed", "3");
      // The summary is the manual proof's. An automatic completion would have left it null.
      expect(settled).toMatchObject({
        deliveryId,
        version: "3",
        state: {
          kind: "completed",
          acceptedAt,
          summary: "Kept the dates.",
          firstKeptEntryId: null,
        },
      });
      expect(control.count("profile-a", manualCompact)).toBe(1);
      control.finishPrompt(capablePrompt);
      const capableEnd = finished(await f.phase(1, capable.roundId, "finished"));
      control.unhold("profile-a", "session/prompt");
      // The duplicate proof changed nothing.
      expect(f.operation(1, capable.threadId, deliveryId)).toEqual(settled);
      expect(deliveryId).not.toBe(instructed.operation.deliveryId);

      // Each peer clears into a fresh session on a held session/new.
      const threads = [
        {
          profile: "profile-b" as const,
          threadId: baseline.threadId,
          old: baselineEnd.root.sessionId,
        },
        {
          profile: "profile-a" as const,
          threadId: capable.threadId,
          old: capableEnd.root.sessionId,
        },
      ];
      for (const { profile, threadId, old } of threads) {
        const history = messages(f, threadId);
        expect(history.length).toBeGreaterThan(1);
        control.hold(profile, "session/new");
        const since = control.ledger.items.length;
        const release = f.holdBindingCommit();
        const clear = await f.rpc(1, "thread.clear", { threadId }, "contextOperation");
        expect(clear.operation).toMatchObject({
          action: "clear",
          threadId,
          version: "1",
          state: { kind: "accepted" },
        });
        const fresh = await control.arrived(profile, "session/new", since);
        expect(fresh.wire).toMatchObject({ params: { cwd: f.directory, mcpServers: [] } });
        // While the peer holds its answer, the clear reads as accepted.
        expect(
          await f.installed(1, threadId, clear.operation.deliveryId, "accepted", "1"),
        ).toMatchObject({ state: { kind: "accepted" } });
        const nativeSessionId = control.finishSession(fresh);
        // The verified ID waits at the binding write. The installed operation is still version 1.
        await f.commits.until((c) => c.deliveryId === clear.operation.deliveryId, 0, 30000);
        expect(f.operation(1, threadId, clear.operation.deliveryId)).toMatchObject({
          version: "1",
          state: { kind: "accepted" },
        });
        release();
        const completed = await f.installed(
          1,
          threadId,
          clear.operation.deliveryId,
          "completed",
          "2",
        );
        expect(completed.state).toMatchObject({
          kind: "completed",
          nativeSessionId,
          acceptedAt: clear.operation.state.acceptedAt,
        });
        expect(nativeSessionId).not.toBe(String(old));
        expect(String(nativeSessionId).length).toBeGreaterThan(0);
        // One session/new for the clear, on the same authorized directory. The old history stays.
        expect(control.requests(profile, "session/new").slice(-1)).toEqual([fresh]);
        expect(messages(f, threadId)).toEqual(history);
        expect(control.sessionMessages(String(old)).length).toBeGreaterThan(0);
        control.unhold(profile, "session/new");
      }
      // On A the next turn runs in the fresh session, and the thread keeps its earlier messages.
      const next = await f.rpc(
        1,
        "input.send",
        { threadId: capable.threadId, content: content("Start a new notebook.") },
        "inputScheduled",
      );
      finished(await f.phase(1, next.roundId, "finished"));
      const last = control.prompts.at(-1);
      expect(last?.sessionId).not.toBe(String(capableEnd.root.sessionId));
      expect(control.sessionMessages(String(last?.sessionId)).map((m) => m.text)).toEqual([
        "Start a new notebook.",
        "Fixture answer.",
      ]);
      expect(messages(f, capable.threadId).map((m) => m[1])).toContain(
        "Summarize the last reading.",
      );
      // Every native write happened once per action and target.
      expect(control.count("profile-a", manualCompact)).toBe(1);
      expect(control.count("profile-b", manualCompact)).toBe(0);
    }),
  240_000,
);
