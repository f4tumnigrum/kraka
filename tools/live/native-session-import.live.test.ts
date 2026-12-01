// Live cases 5; exact names [
//   "1. Four history sources in the selected project (J-1.1)",
//   "2. Two imports, one thread (J-6.3)",
//   "3. Unsupported history",
//   "4. Explicit handoff (J-6.5)",
//   "5. Refused continuation (J-6.5)"
// ]
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { readNativeImportForThread, SessionBindings } from "@kraka/environment";
import type { NativeSessionSource, ThreadId } from "@kraka/protocol";
import {
  buildNativePeers,
  openFixtureImport,
  openNativeImport,
  type NativePeers,
} from "../fixtures/session/native-import-daemon";
import { commandId as command } from "../fixtures/shared/command-id";
import { seeds, type Family } from "../fixtures/session/native-history";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { sampleRequest } from "../fixtures/replay/replay-launch";

let root: string, peers: NativePeers;
beforeAll(async () => {
  expect(Bun.version).toBe("1.4.5");
  root = await mkdtemp(join(tmpdir(), "kraka-s40-peers-"));
  peers = await buildNativePeers(root);
}, 180_000);
afterAll(async () => {
  if (root) await removeFixtureState(root);
}, 60_000);

const families: Family[] = ["codex", "claude-code", "pi", "acp"];
type Listing = { list(instanceId: string, client?: 0 | 1): Promise<NativeSessionSource[]> };
function listing(f: {
  projectId: string;
  rpc: Awaited<ReturnType<typeof openNativeImport>>["rpc"];
}): Listing {
  return {
    async list(instanceId, client = 0) {
      const listed = await f.rpc(
        client,
        "executor.listNativeSessions",
        { projectId: f.projectId, instanceId, cursor: null },
        "nativeSessionsListed",
      );
      if (listed.listing.kind !== "available") throw Error(listed.listing.reason);
      return listed.listing.sessions.map((row) => row.source);
    },
  };
}
const wire = v.object({ params: v.object({ cwd: v.optional(v.string()) }) });
const count = (db: { query(sql: string): { get(): unknown } }, table: string) =>
  v.parse(v.object({ n: v.number() }), db.query(`SELECT COUNT(*) n FROM ${table}`).get()).n;

test("1. Four history sources in the selected project (J-1.1)", async () => {
  const f = await openNativeImport(peers);
  let final: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const threads = new Map<Family, ThreadId>();
    for (const family of families) {
      const instance = f.instances[family],
        [selected] = seeds[family];
      const listed = await f.rpc(
        0,
        "executor.listNativeSessions",
        { projectId: f.projectId, instanceId: instance.id, cursor: null },
        "nativeSessionsListed",
      );
      // The selections are read back from the receipt.
      expect(listed).toMatchObject({
        projectId: f.projectId,
        directory: f.history.selected,
        instanceId: instance.id,
        displayName: instance.label,
        family,
      });
      if (listed.listing.kind !== "available") throw Error(listed.listing.reason);
      // The other project's record never reaches this listing.
      expect(listed.listing.sessions.map((s) => String(s.source.nativeSessionId))).toEqual([
        selected.id,
      ]);
      expect(listed.listing).toMatchObject({ coverage: "complete", skipped: 0, next: null });
      const row = listed.listing.sessions[0];
      if (!row) throw Error("Missing listed session");
      expect(row.family).toBe(family);
      expect(row.source.directory).toBe(f.history.selected);
      const first = selected.messages[0]?.at,
        last = selected.messages.at(-1)?.at;
      // ACP session info carries no creation time, and file-backed sources report their file time as the update.
      if (family !== "acp") expect(row.createdAt).toBe(first ?? null);
      if (family === "codex" || family === "acp") expect(row.updatedAt).toBe(last ?? null);
      const imported = await f.rpc(
        0,
        "executor.importNativeSession",
        { projectId: f.projectId, source: row.source, expectedBinding: null },
        "nativeSessionImported",
      );
      expect(imported).toMatchObject({
        family,
        imported: 4,
        skipped: 0,
        history: { coverage: "complete", omitted: 0 },
        source: row.source,
      });
      // Codex, Pi and the ACP peer that resumes declare a continuation identity. The other imports stay read-only.
      expect(imported.continuation.choice).toEqual(
        family === "codex" || family === "acp" || family === "pi"
          ? { kind: "nativeResume", nativeSessionId: row.source.nativeSessionId }
          : { kind: "unavailable", reason: "resumeUnsupported" },
      );
      threads.set(family, imported.threadId);
    }
    for (const family of families) {
      const threadId = threads.get(family),
        [selected] = seeds[family];
      if (!threadId) throw Error("Missing imported thread");
      const saved = readNativeImportForThread(f.store, threadId);
      // Native rows keep their IDs, roles and dates. ACP replays carry no time, so none is invented.
      expect(saved?.messages.map((m) => [m.nativeId, m.role, m.at])).toEqual(
        selected.messages.map((m) => [m.id, m.role, family === "acp" ? null : m.at]),
      );
    }
    // Where the family speaks RPC, the listing call names the selected directory.
    const codexLists = f.codexLedger().filter((row) => row.event === "thread/list");
    expect(codexLists.length).toBeGreaterThan(0);
    for (const row of codexLists) expect(row.cwd).toBe(f.history.selected);
    const acpLists = f.acp.ledger.items.filter((e) => e.kind === "session/list");
    expect(acpLists.length).toBeGreaterThan(0);
    for (const e of acpLists) expect(v.parse(wire, e.wire).params.cwd).toBe(f.history.selected);
  } finally {
    final = await f.close();
  }
  // Through peer EOF: no prompt, no new session and no byte of native history changed.
  expect(final.unchanged).toBe(true);
  const events = final.codex.map((row) => row.event);
  expect(events).not.toContain("turn/start");
  expect(events).not.toContain("thread/resume");
  expect(final.codex.filter((row) => row.event === "policy").every((row) => row.probe)).toBe(true);
  for (const kind of ["session/new", "session/prompt", "session/resume"])
    expect(final.acp.filter((e) => e.kind === kind)).toEqual([]);
  expect(final.acp.filter((e) => e.kind === "initialize").length).toBe(
    final.acp.filter((e) => e.kind === "eof").length,
  );
  expect(final.pi.filter((row) => JSON.stringify(row).includes('"type":"prompt"'))).toEqual([]);
}, 120_000);

test("2. Two imports, one thread (J-6.3)", async () => {
  const f = await openNativeImport(peers);
  let final: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const instanceId = f.instances.codex.id,
      [selected] = seeds.codex;
    const [source] = await listing(f).list(instanceId);
    if (!source) throw Error("Missing Codex session");
    const alias = { ...source, directory: f.history.alias };
    const release = f.hold();
    const payload = (from: NativeSessionSource) => ({
      projectId: f.projectId,
      source: from,
      expectedBinding: null,
    });
    const fromCanonical = f.receipt(
      0,
      "executor.importNativeSession",
      payload(source),
      command("import-canonical"),
    );
    const fromAlias = f.receipt(
      1,
      "executor.importNativeSession",
      payload(alias),
      command("import-alias"),
    );
    // Both writers reach the barrier before either opens its transaction.
    await f.arrivals.until((a) => a.commandId === "import-canonical");
    await f.arrivals.until((a) => a.commandId === "import-alias");
    expect(new Set(f.arrivals.items.map((a) => a.key)).size).toBe(1);
    expect(f.commits.items).toEqual([]);
    release();
    const [canonical, aliased] = await Promise.all([fromCanonical, fromAlias]);
    const result = (receipt: typeof canonical) => {
      if (receipt.kind !== "accepted" || receipt.result.kind !== "nativeSessionImported")
        throw Error(JSON.stringify(receipt));
      return receipt.result;
    };
    const first = result(canonical),
      second = result(aliased);
    expect(second.threadId).toBe(first.threadId);
    expect(second.source).toEqual(first.source);
    expect([first.imported, second.imported].sort()).toEqual([0, 4]);
    expect(f.commits.items.map((c) => c.threadId)).toEqual([first.threadId, first.threadId]);
    const committed = () =>
      f.read((db) => ({
        mappings: count(db, "native_imports"),
        provenance: count(db, "native_import_messages"),
        messages: v.parse(
          v.object({ n: v.number() }),
          db
            .query("SELECT COUNT(*) n FROM messages WHERE json_extract(data,'$.threadId')=?")
            .get(first.threadId),
        ).n,
        threads: count(db, "threads"),
      }));
    expect(committed()).toEqual({ mappings: 1, provenance: 4, messages: 4, threads: 1 });
    await f.restart();
    // The original command replays its receipt from the reopened store.
    expect(
      await f.receipt(
        0,
        "executor.importNativeSession",
        payload(source),
        command("import-canonical"),
      ),
    ).toEqual(canonical);
    expect(committed()).toEqual({ mappings: 1, provenance: 4, messages: 4, threads: 1 });
    const relisted = await f.rpc(
      0,
      "executor.listNativeSessions",
      { projectId: f.projectId, instanceId, cursor: null },
      "nativeSessionsListed",
    );
    expect(relisted.listing).toMatchObject({ sessions: [{ threadId: first.threadId }] });
    // Continue once. The preview offers native resume of the imported identity.
    const model = { id: "gpt-5.4", options: { effort: "medium" } };
    const { preview } = await f.rpc(
      0,
      "thread.previewSession",
      {
        threadId: first.threadId,
        sourceRoundId: null,
        targetInstanceId: instanceId,
        model,
        proposedInput: sampleRequest.input,
        expectedBinding: null,
      },
      "sessionTransitionPreview",
    );
    if (preview.kind !== "resumeSession") throw Error(JSON.stringify(preview));
    expect(String(preview.nativeSessionId)).toBe(selected.id);
    // Open that thread first, so the round's end arrives as a change.
    const replica = f.replica(0);
    await (await replica.client.open(first.threadId, null, true)).receipt;
    const rounds = () =>
      Object.values(replica.cache.read().rows).flatMap((r) =>
        r.row?.objectType === "round" ? [r.row.value] : [],
      );
    await f.rpc(
      0,
      "thread.switchSession",
      { previewId: preview.id },
      "sessionSwitchAccepted",
      command("continue"),
    );
    await replica.until(
      () => rounds().some((r) => r.attempt.phase.kind === "finished"),
      "the continued round to finish",
      30_000,
    );
    const [round] = rounds();
    if (round?.attempt.phase.kind !== "finished") throw Error("Missing finished round");
    const { transition } = await f.rpc(
      0,
      "thread.readSessionTransition",
      { threadId: first.threadId, operationId: command("continue") },
      "sessionTransition",
    );
    // The current binding names the instance, the native session and the new attempt.
    expect(transition).toMatchObject({
      kind: "resumeSession",
      priorBinding: null,
      currentBinding: {
        threadId: first.threadId,
        instanceId,
        family: "codex",
        nativeSessionId: selected.id,
        epoch: 1,
        attemptId: round.attempt.attemptId,
      },
    });
    expect(new SessionBindings(f.store, "").get(first.threadId)).toEqual(transition.currentBinding);
    expect(String(round.attempt.phase.root.sessionId)).toBe(selected.id);
    // The peer saw one resume of that session and one prompt on it.
    const ledger = f.codexLedger();
    expect(
      ledger.filter((row) => row.event === "thread/resume").map((row) => row.threadId),
    ).toEqual([selected.id]);
    expect(ledger.filter((row) => row.event === "turn/start")).toHaveLength(1);
    expect(ledger.filter((row) => row.event === "root").map((row) => row.session)).toEqual([
      selected.id,
    ]);
    expect(count(f.store.db, "native_imports")).toBe(1);
  } finally {
    final = await f.close();
  }
  expect(final.unchanged).toBe(true);
  expect(final.codex.filter((row) => row.event === "turn/start")).toHaveLength(1);
}, 180_000);

test("3. Unsupported history", async () => {
  const f = await openNativeImport(peers, { acp: "resume-only" });
  let final: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const instanceId = f.instances.acp.id;
    const refreshed = await f.rpc(
      0,
      "executor.refresh",
      { projectId: f.projectId, instanceId },
      "executorRefreshed",
    );
    // Resume and history are separate capabilities with separate reasons.
    if (!refreshed.snapshot) throw Error("Missing ACP snapshot");
    const history = refreshed.snapshot.matrix.readHistory;
    expect(refreshed.snapshot.matrix.resumeSessionAfterProcessExit).toEqual({ kind: "native" });
    if (history.kind !== "unsupported") throw Error("History should be unavailable");
    expect(history.reason).toContain("neither session/list nor session/load");
    const listed = await f.rpc(
      0,
      "executor.listNativeSessions",
      { projectId: f.projectId, instanceId, cursor: null },
      "nativeSessionsListed",
    );
    expect(listed.listing).toEqual({
      kind: "unavailable",
      reason: "resumeOnly",
      detail: history.reason,
    });
    // No record can be invented for a source that cannot be read.
    expect(
      await f.receipt(0, "executor.importNativeSession", {
        projectId: f.projectId,
        source: {
          projectId: f.projectId,
          instanceId,
          account: "unverified",
          directory: f.history.selected,
          historySource: peers.acp,
          nativeSessionId: seeds.acp[0].id,
        },
        expectedBinding: null,
      }),
    ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
    expect(count(f.store.db, "threads")).toBe(0);
    expect(count(f.store.db, "native_imports")).toBe(0);
  } finally {
    final = await f.close();
  }
  for (const kind of ["session/new", "session/list", "session/load", "session/prompt"])
    expect(final.acp.filter((e) => e.kind === kind)).toEqual([]);
  expect(final.acp.some((e) => e.kind === "initialize")).toBe(true);
  expect(final.acp.filter((e) => e.kind === "initialize").length).toBe(
    final.acp.filter((e) => e.kind === "eof").length,
  );
}, 120_000);

async function importFixtureSession(f: Awaited<ReturnType<typeof openFixtureImport>>) {
  const sources = await listing(f).list("alpha");
  // The session seeded in another directory is not offered here.
  expect(sources.map((s) => String(s.nativeSessionId))).toEqual(["native-alpha", "native-second"]);
  const [source] = sources;
  if (!source) throw Error("Missing seeded session");
  const imported = await f.rpc(
    0,
    "executor.importNativeSession",
    { projectId: f.projectId, source, expectedBinding: null },
    "nativeSessionImported",
    command("import"),
  );
  return { source, imported };
}
const next = { text: "Continue with the rollout plan", references: [], attachments: [] };

test("4. Explicit handoff (J-6.5)", async () => {
  const f = await openFixtureImport();
  let final: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const { source, imported } = await importFixtureSession(f);
    const threadId = imported.threadId;
    expect(imported).toMatchObject({ imported: 4, history: { coverage: "complete" } });
    expect(imported.continuation.choice).toEqual({
      kind: "nativeResume",
      nativeSessionId: source.nativeSessionId,
    });
    // The matching identity resumes natively. That round is the addressable point a later transfer starts from.
    const resumed = await f.rpc(
      0,
      "thread.previewSession",
      {
        threadId,
        sourceRoundId: null,
        targetInstanceId: "alpha",
        model: { id: "model-alpha", options: {} },
        proposedInput: next,
        expectedBinding: null,
      },
      "sessionTransitionPreview",
    );
    if (resumed.preview.kind !== "resumeSession") throw Error(JSON.stringify(resumed.preview));
    // The thread is open before the switch, so the round's end arrives as a change.
    const replica = f.replica(0);
    await (await replica.client.open(threadId, null, true)).receipt;
    const rounds = () =>
      Object.values(replica.cache.read().rows).flatMap((r) =>
        r.row?.objectType === "round" ? [r.row.value] : [],
      );
    await f.rpc(
      0,
      "thread.switchSession",
      { previewId: resumed.preview.id },
      "sessionSwitchAccepted",
      command("resume"),
    );
    await f.waitForInput("alpha");
    await replica.until(
      () => rounds().some((r) => r.attempt.phase.kind === "finished"),
      "the resumed round to finish",
      30_000,
    );
    const [round] = rounds();
    const binding = new SessionBindings(f.store, "").get(threadId);
    if (!round || !binding) throw Error("Missing resumed round or binding");
    expect(binding).toMatchObject({
      instanceId: "alpha",
      nativeSessionId: "native-alpha",
      epoch: 1,
    });
    // Same-identity native resume becomes unavailable.
    await f.revise("alpha", { available: false });
    const choices = await f.rpc(
      0,
      "executor.importNativeSession",
      { projectId: f.projectId, source, expectedBinding: binding },
      "nativeSessionImported",
      command("choices"),
    );
    expect(choices).toMatchObject({ threadId, imported: 0 });
    expect(choices.continuation).toMatchObject({
      source,
      target: {
        instanceId: "alpha",
        account: "account-alpha",
        model: { id: "model-alpha" },
        readiness: { operation: { state: "no" } },
        permission: { ceiling: "ask", selected: "ask" },
      },
      choice: { kind: "unavailable", reason: "targetNotReady" },
    });
    await listing(f).list("beta");
    const offer = await f.rpc(
      0,
      "thread.previewSession",
      {
        threadId,
        sourceRoundId: round.id,
        targetInstanceId: "beta",
        model: { id: "model-beta", options: {} },
        proposedInput: next,
        expectedBinding: binding,
      },
      "sessionTransitionPreview",
    );
    const preview = offer.preview;
    if (preview.kind !== "createWithHandoff") throw Error(JSON.stringify(preview));
    // The offer is read while no target exists: the peer has created nothing and received nothing.
    expect(await f.ledger("beta")).toEqual([]);
    expect(preview.target).toMatchObject({ instanceId: "beta", account: "account-beta" });
    // Both long replies cannot fit the history budget. The older one is left out and reported.
    expect(preview.history).toMatchObject({ coverage: "complete", omittedItems: 1 });
    expect(preview.entries.map((e) => [e.role, e.text])).toEqual([
      ["user", "Outline the migration"],
      ["user", "Keep only the risks"],
      ["assistant", `Two risks remain. ${"y".repeat(40_000)}`],
      ["user", next.text],
    ]);
    expect(f.unchanged()).toBe(true);
    await f.rpc(
      0,
      "thread.switchSession",
      { previewId: preview.id },
      "sessionSwitchAccepted",
      command("handoff"),
    );
    await f.waitForInput("beta");
    const { transition } = await f.rpc(
      0,
      "thread.readSessionTransition",
      { threadId, operationId: command("handoff") },
      "sessionTransition",
    );
    if (transition.kind !== "createWithHandoff") throw Error(transition.kind);
    expect(transition).toMatchObject({
      injection: "injected",
      priorBinding: binding,
      currentBinding: { instanceId: "beta", epoch: 2, threadId },
    });
    expect(transition.currentBinding?.nativeSessionId).not.toBe(binding.nativeSessionId);
    // The original thread and its source history stay readable.
    expect(readNativeImportForThread(f.store, threadId)?.messages).toHaveLength(4);
    expect((await listing(f).list("beta")).map((s) => String(s.nativeSessionId))).toEqual([
      "native-alpha",
      "native-second",
    ]);
    const beta = await f.ledger("beta");
    const injected = v.parse(
      v.object({
        cmd: v.object({
          deliveryId: v.string(),
          request: v.object({ entries: v.array(v.unknown()), transferId: v.string() }),
        }),
      }),
      beta.find((e) => e.kind === "invoke"),
    );
    // The first input of the fresh session holds exactly the permitted ordered text.
    expect(injected.cmd.request.entries).toEqual(preview.entries);
    expect(injected.cmd).toMatchObject({
      deliveryId: transition.deliveryId,
      request: { transferId: transition.transferId },
    });
    expect(beta.at(-1)).toMatchObject({ kind: "input", text: next.text });
  } finally {
    final = await f.close();
  }
  expect(final.unchanged).toBe(true);
  // Through EOF by command: one native resume and prompt on the source, one creation and prompt on the target.
  expect(final.alpha.map((e) => [e.kind, e.resume ?? null])).toEqual([
    ["open", "native-alpha"],
    ["subscribe", null],
    ["input", null],
  ]);
  expect(final.beta.map((e) => e.kind)).toEqual([
    "open",
    "subscribe",
    "invoke",
    "subscribe",
    "input",
  ]);
  expect(final.beta[0]).toMatchObject({ kind: "open", resume: null });
}, 120_000);

test("5. Refused continuation (J-6.5)", async () => {
  const f = await openFixtureImport();
  let final: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const { source, imported } = await importFixtureSession(f);
    const threadId = imported.threadId;
    const preview = async () =>
      (
        await f.rpc(
          0,
          "thread.previewSession",
          {
            threadId,
            sourceRoundId: null,
            targetInstanceId: "alpha",
            model: { id: "model-alpha", options: {} },
            proposedInput: next,
            expectedBinding: null,
          },
          "sessionTransitionPreview",
        )
      ).preview;
    const choice = async (id: string, from = source) =>
      (
        await f.rpc(
          0,
          "executor.importNativeSession",
          { projectId: f.projectId, source: from, expectedBinding: null },
          "nativeSessionImported",
          command(id),
        )
      ).continuation.choice;
    expect(await preview()).toMatchObject({ kind: "resumeSession" });
    // A disabled target.
    await f.revise("alpha", { live: true }, false);
    expect(await choice("disabled")).toEqual({ kind: "unavailable", reason: "targetDisabled" });
    expect(await preview()).toMatchObject({ kind: "reject", reason: "targetUnavailable" });
    await f.revise("alpha", { live: true });
    expect(await choice("enabled")).toMatchObject({ kind: "nativeResume" });
    // A requested mode above the target's ceiling.
    const [, second] = await listing(f).list("alpha");
    if (!second) throw Error("Missing second seeded session");
    const over = await f.rpc(
      0,
      "executor.importNativeSession",
      { projectId: f.projectId, source: second, expectedBinding: null, requestedMode: "open" },
      "nativeSessionImported",
      command("ceiling"),
    );
    expect(over.continuation).toMatchObject({
      target: { permission: { ceiling: "ask", selected: "ask" } },
      choice: { kind: "unavailable", reason: "modeOverCeiling" },
    });
    // Another account prints the same native ID.
    await f.signIn("alpha", "account-other");
    expect(await choice("account")).toEqual({ kind: "unavailable", reason: "identityChanged" });
    expect(await preview()).toMatchObject({ kind: "reject", reason: "sourceUnavailable" });
    const [reprinted] = await listing(f).list("alpha");
    if (!reprinted) throw Error("Missing reprinted session");
    expect(reprinted.nativeSessionId).toBe(source.nativeSessionId);
    expect(reprinted.account).toBe("account-other");
    // Under the new account the same printed ID is a source of its own and needs a fresh decision.
    const fresh = await f.rpc(
      0,
      "executor.importNativeSession",
      { projectId: f.projectId, source: reprinted, expectedBinding: null },
      "nativeSessionImported",
      command("fresh"),
    );
    expect(fresh.threadId).not.toBe(threadId);
    expect(fresh.continuation.choice.kind).toBe("nativeResume");
    expect(new SessionBindings(f.store, "").get(threadId)).toBeNull();
    expect(f.calls.every((c) => c.kind === "list" || c.kind === "load")).toBe(true);
  } finally {
    final = await f.close();
  }
  // After EOF neither peer saw a resume, a new session or a prompt.
  expect(final.unchanged).toBe(true);
  expect(final.alpha).toEqual([]);
  expect(final.beta).toEqual([]);
}, 120_000);
