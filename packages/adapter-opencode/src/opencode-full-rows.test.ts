import { afterEach, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as v from "valibot";
import {
  CAPABILITY_IDS,
  canonicalJson,
  type CapabilityId,
  type NativeRequestId,
  type NativeRootTurnId,
} from "@kraka/protocol";
import type { AdapterCommand, FamilyProbe } from "@kraka/environment";
import {
  fresh,
  nativeItem,
  openOpenCodeSite,
  type OpenCodeSite,
} from "../testing/opencode-adapter-site";
import { approvalRequest, classifyFailure } from "./translate";

let site: OpenCodeSite | undefined;
afterEach(async () => {
  const open = site;
  site = undefined;
  await open?.close();
}, 60_000);
type Session = Awaited<ReturnType<OpenCodeSite["open"]>>;
const seed = {
  models: [
    { id: "model-a", variants: [], limit: { context: 128000 } },
    { id: "model-b", variants: [{ id: "high" }] },
  ],
  credentials: [
    { id: "cred_sample", integrationID: "sample", label: "sample", active: true, key: "secret" },
  ],
  integrations: [{ id: "sample", oauth: true }],
  limits: {
    workspace: { id: "workspace-sample" },
    windows: [
      { kind: "rolling", durationMs: 18_000_000, used: 25, limit: 100, resetsInMs: 60_000 },
      { kind: "weekly", durationMs: 604_800_000, used: 1, limit: 4 },
    ],
  },
};
const seeded = { PEER_SEED: JSON.stringify(seed) };
const root = (id: string) => id as NativeRootTurnId;
async function deliver(s: Session, text = "Print seed and confirm the label.") {
  const deliveryId = fresh.delivery();
  const written = await s.invoke({
    kind: "deliverInput",
    capability: "submitTextInput",
    deliveryId,
    attemptId: s.attemptId,
    input: { id: fresh.message(), text, attachments: [], references: [] },
  });
  expect(written).toMatchObject({ kind: "ok", value: { kind: "written" } });
  return { deliveryId, itemId: nativeItem(deliveryId) };
}
async function execution(
  s: Session,
  kind: "started" | "succeeded" | "interrupted" | "failed",
  item: string,
  rootId: string,
  fields: Record<string, unknown> = {},
) {
  if (!site) throw Error("No site");
  const peer = site.peer,
    id = peer.nextId();
  await peer.set({
    messages: {
      sessionID: s.nativeSessionId,
      append: true,
      rows: [
        {
          id: "msg_" + id,
          type: "idle",
          parentID: item,
          sourceEventID: id,
          sourceID: id,
          executionID: rootId,
          ...(kind !== "started" && { time: { completed: Date.now() }, outcome: kind }),
        },
      ],
    },
  });
  await peer.emit("session.execution." + kind, s.nativeSessionId, fields, id);
}
async function assistant(s: Session, id: string, parent: string) {
  await site?.peer.set({
    messages: {
      sessionID: s.nativeSessionId,
      append: true,
      rows: [{ id, type: "assistant", parentID: parent }],
    },
  });
}
const unsupported = (probe: FamilyProbe) =>
  Object.fromEntries(
    Object.entries(probe.declaration.matrix).flatMap(([id, support]) =>
      support.kind === "unsupported" ? [[id, support.reason]] : [],
    ),
  );

test("All 46 rows carry a native route, a stated loss or a reason", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const external = await site.probe();
  expect(Object.keys(external.declaration.matrix)).toEqual([...CAPABILITY_IDS]);
  expect(CAPABILITY_IDS).toHaveLength(46);
  expect(Object.keys(unsupported(external)).sort()).toEqual([
    "configureEnvironment",
    "declareTerms",
    "isolateAccounts",
    "updatePlan",
  ]);
  for (const reason of Object.values(unsupported(external)))
    expect(reason.length).toBeGreaterThan(20);
  expect(external.declaration.matrix.selectPermissionMode).toMatchObject({
    kind: "substitute",
    reason: expect.stringContaining("no separate reviewer"),
  });
  expect(external.declaration).toMatchObject({
    readiness: { authenticated: { state: "yes" }, model: { state: "yes" } },
    input: { receipt: "proof", query: "sameSession" },
    answer: { receipt: "proof" },
    steering: {
      queueNext: { support: { kind: "native" }, accepts: ["text", "image", "file"] },
      insertCurrent: { readReceipt: "yes" },
      restartCurrent: { support: { kind: "unsupported" } },
    },
    requests: { approval: { afterSessionLoss: "liveOnly" } },
    permission: { changeEffective: "nextTool", modes: ["ask", "edits", "open"] },
    childWork: "nativeTask",
  });
  expect(external.sessionTransition).toMatchObject({ account: "sample:sample" });
  expect(external.quotaAccount).toMatch(/^workspace:[0-9a-f]{16}$/);
  await site.close();

  site = await openOpenCodeSite({
    owned: true,
    configurationRoot: true,
    variables: { ...seeded, OPENCODE_FLAGS: "todo" },
  });
  const owned = await site.probe();
  expect(Object.keys(unsupported(owned))).toEqual(["declareTerms"]);
  await site.close();

  site = await openOpenCodeSite({ version: "2.1.0", variables: seeded });
  const narrowed = await site.probe();
  const native = Object.entries(narrowed.declaration.matrix).flatMap(([id, support]) =>
    support.kind === "native" ? [id] : [],
  );
  expect(native.sort()).toEqual([
    "configureWorkspace",
    "declareTransport",
    "exposeReasoning",
    "readHistory",
    "reportRoundEnd",
    "reportToolActivity",
    "resumeSessionAfterProcessExit",
    "startSession",
    "steerCurrentRound",
    "streamResponse",
    "submitTextInput",
  ]);
  expect(unsupported(narrowed).compactContext).toContain("2.1.0");
  const s = await site.open(narrowed);
  const input = await deliver(s);
  expect((await s.kind("deliveryReceived")).receipt).toMatchObject({ itemId: input.itemId });
  expect(() =>
    s.invoke({
      kind: "service",
      capability: "compactContext",
      deliveryId: fresh.delivery(),
      request: { kind: "compact", instructions: null, threadId: fresh.thread() },
    }),
  ).toThrow("Unsupported compactContext");
  expect((await site.peer.ledger()).map((row) => row.id)).toEqual([input.itemId]);
  await site.close();

  site = await openOpenCodeSite({ version: "1.14.19" });
  const legacy = await site.probe();
  expect(Object.keys(unsupported(legacy))).toHaveLength(46);
  expect(unsupported(legacy).startSession).toContain("1.14.19");
}, 120_000);

test("Reasoning, tools, the plan, usage, file changes, child work and the end reach their round", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  const input = await deliver(s);
  await execution(s, "started", input.itemId, "root-A");
  expect(await s.kind("roundStarted")).toMatchObject({ nativeRootTurnId: "root-A" });
  await assistant(s, "msg_reply", input.itemId);
  const part = { assistantMessageID: "msg_reply", ordinal: 0 };
  await peer.emit("session.reasoning.delta", session, { ...part, delta: "Thinking" });
  await peer.emit("session.reasoning.ended", session, { ...part, text: "Thinking." });
  const reasoning = await s.until(
    (p): p is Extract<typeof p, { kind: "contentDelta" }> =>
      p.kind === "contentDelta" && p.finalText !== null,
    "reasoning body",
  );
  expect(reasoning).toMatchObject({ role: "reasoning", finalText: "Thinking." });

  const call = { assistantMessageID: "msg_reply", id: "sample-call-seed" };
  await peer.emit("session.tool.input.started", session, { ...call, name: "shell" });
  await peer.emit("session.tool.called", session, { ...call, input: { command: "printf seed" } });
  await peer.emit("session.tool.progress", session, { ...call, metadata: { shellID: "sh_1" } });
  await peer.emit("session.tool.success", session, {
    ...call,
    content: [{ type: "text", text: "seed" }],
  });
  await s.until(
    (p): p is typeof p => p.kind === "toolActivity" && p.phase === "ended",
    "tool result",
  );
  expect(
    s.payloads().flatMap((p) => (p.kind === "toolActivity" ? [[p.phase, p.input, p.output]] : [])),
  ).toEqual([
    ["started", { command: "printf seed" }, null],
    ["progress", null, null],
    ["ended", null, { text: "seed", status: "completed" }],
  ]);
  expect(s.payloads().flatMap((p) => (p.kind === "toolActivity" ? [p.tool] : []))).toEqual([
    { name: "shell", hint: "command" },
    { name: "shell", hint: "command" },
    { name: "shell", hint: "command" },
  ]);

  await peer.emit("session.tool.failed", session, {
    assistantMessageID: "msg_reply",
    id: "sample-call-lost",
    error: { type: "tool", message: "No such file" },
  });
  await peer.emit("session.tool.success", session, {
    assistantMessageID: "msg_reply",
    id: "sample-call-edit",
    name: "edit",
    output: "Edit applied",
    metadata: {
      diff: "--- notes.md\n+++ notes.md\n@@ -1 +1 @@\n-old\n+new\n",
      filediff: { file: "notes.md", additions: 1, deletions: 1 },
    },
  });
  await peer.emit("session.tool.success", session, {
    assistantMessageID: "msg_reply",
    id: "sample-call-write",
    name: "write",
    content: [
      { type: "text", text: "Wrote" },
      { type: "text", text: "the file" },
    ],
    metadata: { filepath: "fresh.md", exists: false },
  });
  await peer.emit("session.tool.success", session, {
    assistantMessageID: "msg_reply",
    id: "sample-call-exit",
    name: "shell",
    output: "",
    metadata: { exit: 2, diff: "not a patch" },
  });
  const exited = await s.until(
    (p): p is Extract<typeof p, { kind: "toolActivity" }> =>
      p.kind === "toolActivity" && p.callId === "sample-call-exit",
    "tool exit",
  );
  expect(exited.output).toEqual({ text: "", status: "completed", exitCode: 2 });
  expect(exited).not.toHaveProperty("changes");
  expect(
    s
      .payloads()
      .flatMap((p) =>
        p.kind === "toolActivity" && p.callId !== "sample-call-seed" && p.callId !== exited.callId
          ? [[p.output, p.changes]]
          : [],
      ),
  ).toEqual([
    [{ text: "No such file", status: "failed" }, undefined],
    [
      { text: "Edit applied", status: "completed" },
      [
        {
          path: "notes.md",
          change: "modified",
          destination: null,
          patch: "--- notes.md\n+++ notes.md\n@@ -1 +1 @@\n-old\n+new\n",
        },
      ],
    ],
    [
      { text: "Wrote\nthe file", status: "completed" },
      [{ path: "fresh.md", change: "created", destination: null, patch: null }],
    ],
  ]);

  await peer.emit("session.tool.success", session, {
    assistantMessageID: "msg_reply",
    id: "sample-call-todo",
    name: "todowrite",
    metadata: {
      todos: [
        { id: "1", content: "Read the label", status: "completed" },
        { id: "2", content: "Print it", status: "in_progress" },
        { content: "Confirm", status: "pending" },
      ],
    },
  });
  expect((await s.kind("planChanged")).items).toEqual([
    { id: "1", text: "Read the label", state: "complete" },
    { id: "2", text: "Print it", state: "active" },
    { id: "2", text: "Confirm", state: "pending" },
  ]);
  await peer.emit("session.tool.success", session, {
    assistantMessageID: "msg_reply",
    id: "sample-call-subagent",
    name: "subagent",
    metadata: { sessionID: "ses_child" },
  });
  expect(await s.kind("childChanged")).toMatchObject({
    childId: "ses_child",
    parentId: "root-A",
    origin: "nativeTask",
    state: "completed",
  });
  expect(
    s.payloads().find((p) => p.kind === "toolActivity" && p.callId === "sample-call-subagent"),
  ).toMatchObject({ tool: { name: "subagent" }, facts: { taskId: "ses_child" } });

  await peer.set({
    diff: {
      key: session + ":msg_reply",
      files: [
        { path: "label.txt", status: "modified", patch: "@@ -1 +1 @@\n-seed\n+amber\n" },
        { path: "old.txt", status: "renamed", destination: "new.txt" },
      ],
    },
  });
  const step = await peer.emit("session.step.ended", session, {
    assistantMessageID: "msg_reply",
    tokens: { input: 10, output: 4, reasoning: 2, cache: { read: 3 } },
    cost: 0.25,
    files: ["label.txt", "old.txt"],
  });
  expect(await s.kind("usageUpdated")).toEqual({
    kind: "usageUpdated",
    sourceId: step,
    attemptId: s.attemptId,
    scope: "step",
    counters: {
      uncachedInput: 10,
      cacheRead: 3,
      cacheWrite: null,
      output: 4,
      reasoning: 2,
      total: 19,
    },
    cost: 0.25,
    currency: "USD",
    priceSource: "reported",
  });
  expect(await s.kind("contextUpdated")).toEqual({
    kind: "contextUpdated",
    attemptId: s.attemptId,
    usedTokens: 19,
  });
  await s.until(
    (p): p is typeof p => p.kind === "fileChanged" && p.path === "old.txt",
    "second file change",
  );
  expect(
    s
      .payloads()
      .flatMap((p) =>
        p.kind === "fileChanged" ? [[p.path, p.change, p.destination, p.patch]] : [],
      ),
  ).toEqual([
    ["label.txt", "modified", null, "@@ -1 +1 @@\n-seed\n+amber\n"],
    ["old.txt", "moved", "new.txt", null],
  ]);

  await execution(s, "failed", input.itemId, "root-A", {
    error: { type: "provider.quota", message: "Sample provider quota exhausted." },
  });
  expect(await s.kind("roundEnded")).toMatchObject({
    nativeRootTurnId: "root-A",
    endTimeEvidence: { source: "executorReported" },
    outcome: {
      reason: "failed",
      failure: { kind: "usageLimit", resetAt: null },
      nativeReason: "provider.quota",
    },
  });
  const kinds = (type: string) => classifyFailure({ type, message: "m", retryAfterMs: 500 });
  expect(kinds("provider.auth")).toMatchObject({ kind: "authentication" });
  expect(kinds("provider.rate-limit")).toEqual({
    kind: "operationRejected",
    message: "provider.rate-limit: m",
  });
  expect(
    classifyFailure({ type: "provider.rate-limit", message: "m", retryAfterMs: 500 }, 1000),
  ).toEqual({
    kind: "usageLimit",
    resetAt: 1500,
  });
  expect(classifyFailure({ type: "provider.go-limit", message: "m" }, 1000)).toEqual({
    kind: "usageLimit",
    resetAt: null,
  });
  expect(kinds("provider.timeout")).toMatchObject({ kind: "transportError" });
  expect(kinds("provider.content-filter")).toMatchObject({ kind: "operationRejected" });
  expect(kinds("provider.quota")).toEqual({ kind: "usageLimit", resetAt: null });
  expect(classifyFailure({ type: "provider.quota", retryAfterMs: 500 }, 1000)).toEqual({
    kind: "usageLimit",
    resetAt: 1500,
  });
  expect(classifyFailure({ type: "provider.quota" }, 1000)).toEqual({
    kind: "usageLimit",
    resetAt: null,
  });
  expect(kinds("provider.transport")).toEqual({ kind: "transportError", message: "m" });
  expect(kinds("protocol")).toEqual({ kind: "protocolError", message: "m" });
  expect(kinds("something.new")).toEqual({ kind: "unknown", message: "something.new: m" });

  const cost = await s.invoke({
    kind: "service",
    capability: "reportCost",
    deliveryId: fresh.delivery(),
    request: { kind: "cost", scope: "session" },
  });
  expect<unknown>(cost).toEqual({
    kind: "ok",
    value: {
      kind: "service",
      result: {
        scope: "session",
        nativeSessionId: session,
        amounts: [{ amount: 0, currency: "USD", priceSource: "reported" }],
      },
    },
  });
  const usage = await s.invoke({
    kind: "service",
    capability: "reportTokenUsage",
    deliveryId: fresh.delivery(),
    request: { kind: "usage", scope: "session" },
  });
  expect<unknown>(usage).toMatchObject({
    value: { result: { scope: "session", counters: { uncachedInput: 0, total: 0 } } },
  });
}, 60_000);

test("Images and files travel as stored bytes, and steering reads once", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId,
    dir = site.dir;
  const stored = (name: string, mediaType: string, bytes: Uint8Array, kind: "image" | "file") => {
    const path = join(dir, name);
    writeFileSync(path, bytes);
    const reference = { kind, id: crypto.randomUUID(), version: "1", name, mediaType };
    return {
      reference: reference as never,
      path,
      mediaType,
      byteLength: bytes.length,
      digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
    };
  };
  const image = stored("leaf.png", "image/png", new Uint8Array([137, 80, 78, 71]), "image"),
    file = stored("notes.txt", "text/plain", new TextEncoder().encode("amber"), "file");
  const send = (
    capability: "submitImageInput" | "submitFileInput",
    carriers: (typeof image)[],
    deliveryId = fresh.delivery(),
  ) =>
    s.invoke({
      kind: "deliverInput",
      capability,
      deliveryId,
      attemptId: s.attemptId,
      input: {
        id: fresh.message(),
        text: "Read these.",
        attachments: carriers.map((c) => c.reference),
        references: [],
      },
      carriers,
    });
  expect(await send("submitFileInput", [{ ...file, digest: image.digest }])).toMatchObject({
    kind: "rejected",
    reason: "invalidState",
  });
  expect(await peer.ledger()).toEqual([]);
  const first = fresh.delivery();
  expect(await send("submitImageInput", [image, file], first)).toMatchObject({ kind: "ok" });
  expect((await s.kind("deliveryReceived")).receipt).toMatchObject({ itemId: nativeItem(first) });
  expect((await peer.ledger())[0]?.payload).toEqual({
    text: "Read these.",
    files: [
      { uri: pathToFileURL(image.path).href, mime: "image/png" },
      { uri: pathToFileURL(file.path).href, mime: "text/plain" },
    ],
  });

  const steer = (
    mode: "insertCurrent" | "queueNext" | "restartCurrent",
    carriers: (typeof image)[] = [],
  ) => {
    const deliveryId = fresh.delivery(),
      id = fresh.message();
    const command: AdapterCommand = {
      kind: "steer",
      capability: carriers.length
        ? "steerCurrentWithAttachments"
        : mode === "queueNext"
          ? "queueNextInput"
          : "steerCurrentRound",
      deliveryId,
      attemptId: s.attemptId,
      mode,
      input: {
        id,
        text: "Use the word amber.",
        attachments: carriers.map((c) => c.reference),
        references: [],
      },
      ...(carriers.length && { carriers }),
    };
    return { deliveryId, id, result: s.invoke(command) };
  };
  const inserted = steer("insertCurrent", [file]);
  expect(await inserted.result).toMatchObject({ kind: "ok" });
  const queued = steer("queueNext");
  expect(await queued.result).toMatchObject({ kind: "ok" });
  expect(await steer("restartCurrent").result).toMatchObject({
    kind: "rejected",
    reason: "unsupported",
  });
  const state = await fetch(peer.url + "/control/ledger").then((r) => r.json());
  expect<unknown>(state).toMatchObject([
    { delivery: "steer" },
    { id: nativeItem(inserted.deliveryId), delivery: "steer", payload: { files: [{}] } },
    { id: nativeItem(queued.deliveryId), delivery: "queue" },
  ]);
  const read = await peer.emit("session.inbox.delivered", session, {
    inboxID: nativeItem(inserted.deliveryId),
  });
  expect(await s.kind("steerRead")).toMatchObject({ messageId: inserted.id });
  await peer.emit("session.inbox.delivered", session, {}, read);
  const marker = await peer.emit("session.usage.updated", session, {});
  await s.until(
    (p): p is typeof p => p.kind === "sessionObservation" && p.sourceId === marker,
    "m",
  );
  expect(s.payloads().filter((p) => p.kind === "steerRead")).toHaveLength(1);

  const stop = () =>
    s.invoke({
      kind: "stop",
      capability: "stopRound",
      deliveryId: fresh.delivery(),
      attemptId: s.attemptId,
    });
  expect(await stop()).toMatchObject({ kind: "rejected", reason: "invalidState" });
  await execution(s, "started", nativeItem(first), "root-A");
  await s.kind("roundStarted");
  await peer.set({ active: { sessionID: session, value: true } });
  expect(await stop()).toMatchObject({ kind: "ok", value: { kind: "written" } });
  await execution(s, "interrupted", nativeItem(first), "root-A", { reason: "user" });
  expect((await s.kind("roundEnded")).outcome).toEqual({ reason: "stopped", nativeReason: "user" });
  expect((await peer.state()).writes["interrupt:" + session]).toBe(1);
}, 60_000);

test("Approvals and forms are answered once, and a live request survives a reconnect", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  const input = await deliver(s);
  await assistant(s, "msg_reply", input.itemId);
  const ask = async (id: string, fields: Record<string, unknown>) => {
    const request = {
      id,
      action: "shell",
      resources: ["printf seed"],
      source: { type: "tool", messageID: "msg_reply", id: "sample-call-seed" },
      ...fields,
    };
    await peer.set({ permission: { ...request, sessionID: session } });
    await peer.emit("permission.asked", session, request);
    return s.until(
      (p): p is Extract<typeof p, { kind: "requestOpened" }> =>
        p.kind === "requestOpened" && p.requestId === id,
      "request " + id,
    );
  };
  const answer = (requestId: string, reply: object) => {
    const deliveryId = fresh.delivery(),
      attemptId = fresh.attempt();
    return s.invoke({
      kind: "deliverAnswer",
      capability: "answerApprovalChoices",
      deliveryId,
      attemptId,
      requestId: requestId as NativeRequestId,
      answer: {
        authorId: "owner",
        at: Date.now(),
        attemptId,
        deliveryId,
        content: { kind: "message", messageId: fresh.message() },
      } as never,
      reply: reply as never,
    });
  };
  const choice = (choiceKey: string, decision: string, scope: string) => ({
    kind: "approval",
    choiceKey,
    decision,
    scope,
  });
  const first = await ask("per_once", {});
  expect(first).toMatchObject({
    recovery: "liveOnly",
    body: {
      kind: "approval",
      tool: "command",
      requestedTool: { id: "sample-call-seed", target: "printf seed" },
      detail: { title: null, command: "printf seed", cwd: null, paths: [], reason: null },
      choices: [
        { key: "once", scope: "once", allowsEdit: false },
        { key: "session", scope: "session", allowsEdit: false },
        { key: "reject", scope: "once", allowsEdit: false },
      ],
    },
    approval: { permission: "term.input" },
  });
  expect(
    approvalRequest({ action: "edit", resources: ["notes/a.md", "notes/b.md"] }).body,
  ).toMatchObject({
    kind: "approval",
    tool: "file",
    detail: {
      title: null,
      command: null,
      cwd: null,
      paths: ["notes/a.md", "notes/b.md"],
      reason: null,
    },
  });
  expect(await answer("per_once", choice("always", "allow", "project"))).toMatchObject({
    kind: "rejected",
    reason: "unsupported",
  });
  expect(await answer("per_once", choice("once", "allow", "once"))).toMatchObject({ kind: "ok" });
  expect((await s.kind("deliveryReceived", "answer receipt", s.seen.length - 1)).receipt).toEqual({
    kind: "answer",
    sessionId: session,
    requestId: "per_once" as NativeRequestId,
  });
  expect(await answer("per_once", choice("once", "allow", "once"))).toMatchObject({
    kind: "rejected",
    reason: "requestExpired",
  });

  await ask("per_session", { action: "edit", resources: ["label.txt"] });
  expect(await answer("per_session", choice("session", "allow", "session"))).toMatchObject({
    kind: "ok",
  });
  const rules = (await peer.state()).sessions[session]?.permissions;
  expect<unknown>(rules).toEqual([
    { action: "edit", resource: "label.txt", effect: "allow" },
    { action: "shell", resource: "*", effect: "ask" },
    { action: "edit", resource: "*", effect: "ask" },
    { action: "external_directory", resource: "*", effect: "ask" },
  ]);
  expect((await ask("per_always", { save: ["printf *"] })).body).toMatchObject({
    choices: [
      { key: "once" },
      { key: "session" },
      { key: "always", scope: "project" },
      { key: "reject" },
    ],
  });
  expect(await answer("per_always", choice("always", "allow", "project"))).toMatchObject({
    kind: "ok",
  });
  await ask("per_reject", {});
  expect(await answer("per_reject", choice("reject", "deny", "once"))).toMatchObject({
    kind: "ok",
  });

  const form = {
    id: "frm_label",
    questions: [
      { key: "label", text: "Which label?", options: ["amber", "seed"] },
      { key: "note", text: "Any note?" },
    ],
    source: { type: "tool", messageID: "msg_reply", id: "sample-call-form" },
  };
  await peer.set({ form: { ...form, sessionID: session } });
  await peer.emit("form.created", session, form);
  const question = await s.until(
    (p): p is Extract<typeof p, { kind: "requestOpened" }> =>
      p.kind === "requestOpened" && p.requestId === "frm_label",
    "form",
  );
  expect(question.body).toEqual({
    kind: "question",
    questions: [
      {
        key: "label",
        text: "Which label?",
        choices: ["amber", "seed"],
        options: [
          { label: "amber", description: null },
          { label: "seed", description: null },
        ],
      },
      { key: "note", text: "Any note?", choices: [] },
    ],
  });
  const answers = (label: string) => ({
    kind: "question",
    answers: [
      { questionKey: "label", answer: label },
      { questionKey: "note", answer: "none" },
    ],
  });
  expect(await answer("frm_label", answers("violet"))).toMatchObject({
    kind: "rejected",
    reason: "unsupported",
  });
  expect(await answer("frm_label", answers("amber"))).toMatchObject({ kind: "ok" });
  expect((await peer.state()).replies).toEqual([
    {
      kind: "permission",
      id: "per_once",
      sessionID: session,
      verb: "reply",
      body: { decision: "once" },
    },
    {
      kind: "permission",
      id: "per_session",
      sessionID: session,
      verb: "reply",
      body: { decision: "once" },
    },
    {
      kind: "permission",
      id: "per_always",
      sessionID: session,
      verb: "reply",
      body: { decision: "always" },
    },
    {
      kind: "permission",
      id: "per_reject",
      sessionID: session,
      verb: "reply",
      body: { decision: "reject" },
    },
    {
      kind: "form",
      id: "frm_label",
      sessionID: session,
      verb: "reply",
      body: { answers: { label: "amber", note: "none" } },
    },
  ]);

  await ask("per_kept", {});
  await ask("per_gone", {});
  const attached = site.control.journal.items.length;
  await peer.control("drop-streams", {});
  await fetch(peer.url + "/api/session/" + session + "/permission/per_gone/reply", {
    method: "POST",
    body: JSON.stringify({ decision: "reject" }),
  });
  await site.control.journal.until((n) => n.kind === "sseAttached", attached);
  const closed = await s.kind("requestClosed", "vanished request");
  expect(closed.requestId).toBe("per_gone" as NativeRequestId);
  expect(await answer("per_gone", choice("once", "allow", "once"))).toMatchObject({
    kind: "rejected",
    reason: "requestExpired",
  });
  expect(await answer("per_kept", choice("once", "allow", "once"))).toMatchObject({ kind: "ok" });
}, 60_000);

test("A request still waiting in the service is restored by its native ID after a resume", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const peer = site.peer,
    probe = await site.probe(),
    first = await site.open(probe),
    session = first.nativeSessionId;
  const input = await deliver(first);
  await execution(first, "started", input.itemId, "root-A");
  await first.kind("roundStarted");
  await assistant(first, "msg_reply", input.itemId);
  const request = {
    id: "per_live",
    action: "shell",
    resources: ["printf seed"],
    source: { type: "tool", messageID: "msg_reply", id: "sample-call-seed" },
  };
  await peer.set({ permission: { ...request, sessionID: session } });
  await peer.emit("permission.asked", session, request);
  await first.kind("requestOpened");
  await first.close("restart");
  const again = await site.open(probe, session, { attemptId: first.attemptId }, 1);
  expect(again.session.epoch).toBe(2);
  const history = await again.invoke({
    kind: "nativeAction",
    capability: "readHistory",
    action: "readHistory",
    target: root("root-A"),
    deliveryId: input.deliveryId,
  });
  expect<unknown>(history).toEqual({
    kind: "ok",
    value: { kind: "history", rows: [], next: null },
  });
  const restored = await again.kind("requestOpened", "restored request");
  expect(restored).toMatchObject({ requestId: "per_live", attemptId: first.attemptId });
  const deliveryId = fresh.delivery(),
    answerAttempt = fresh.attempt();
  expect(
    await again.invoke({
      kind: "deliverAnswer",
      capability: "answerApprovalChoices",
      deliveryId,
      attemptId: answerAttempt,
      requestId: "per_live" as NativeRequestId,
      answer: {
        authorId: "owner",
        at: Date.now(),
        attemptId: answerAttempt,
        deliveryId,
        content: { kind: "message", messageId: fresh.message() },
      } as never,
      reply: { kind: "approval", choiceKey: "once", decision: "allow", scope: "once" },
    }),
  ).toMatchObject({ kind: "ok" });
  expect((await peer.state()).replies).toMatchObject([
    { id: "per_live", body: { decision: "once" } },
  ]);
  expect(again.payloads().some((p) => p.kind === "roundEnded")).toBe(false);
}, 60_000);

test("A new mode is written to the session and applies from the next tool", async () => {
  site = await openOpenCodeSite({
    variables: seeded,
    permission: { selected: "ask", ceiling: "edits" },
  });
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  const set = (selected: string) =>
    s.invoke({
      kind: "setPermission",
      capability: "changePermissionDuringRun",
      deliveryId: fresh.delivery(),
      selected,
    });
  expect(await set("open")).toMatchObject({ kind: "rejected", reason: "unsupported" });
  expect((await peer.state()).writes["permissions:" + session]).toBeUndefined();
  expect<unknown>(await set("edits")).toMatchObject({
    kind: "ok",
    value: { result: { selected: "edits", effectiveAt: "nextTool" } },
  });
  expect(await s.kind("permissionApplied")).toMatchObject({
    mode: "edits",
    effectiveAt: "nextTool",
    enforcement: "native",
  });
  expect<unknown>((await peer.state()).sessions[session]?.permissions).toEqual([
    { action: "shell", resource: "*", effect: "ask" },
    { action: "edit", resource: "*", effect: "allow" },
    { action: "external_directory", resource: "*", effect: "ask" },
  ]);
}, 60_000);

test("A fork copies history before an exclusive boundary, and a rewind leaves files alone", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const peer = site.peer,
    s = await site.open(await site.probe()),
    session = s.nativeSessionId;
  const items: string[] = [];
  for (const rootId of ["root-1", "root-2", "root-3"]) {
    const input = await deliver(s, "Round " + rootId);
    items.push(input.itemId);
    await execution(s, "succeeded", input.itemId, rootId);
  }
  const fork = (target: string | null) =>
    s.invoke({
      kind: "nativeAction",
      capability: "forkAtRound",
      action: "fork",
      deliveryId: fresh.delivery(),
      target: target === null ? null : root(target),
    });
  await peer.set({ active: { sessionID: session, value: true } });
  expect(await fork("root-2")).toMatchObject({ kind: "rejected", reason: "invalidState" });
  await peer.set({ active: { sessionID: session, value: false } });
  expect(await fork("root-9")).toMatchObject({ kind: "rejected", reason: "notFound" });
  const forked = await fork("root-2");
  if (forked.kind !== "ok" || forked.value.kind !== "nativeBinding") throw Error("No fork");
  const child = forked.value.nativeSessionId;
  expect(child).not.toBe(session);
  const users = async (id: string) =>
    ((await peer.state()).messages[id] ?? []).flatMap((row) =>
      row.type === "user" ? [row.id] : [],
    );
  expect(await users(child)).toEqual(items.slice(0, 2));
  const whole = await fork("root-3");
  if (whole.kind !== "ok" || whole.value.kind !== "nativeBinding") throw Error("No fork");
  expect(await users(whole.value.nativeSessionId)).toEqual(items);
  expect(await users(session)).toEqual(items);

  const rewind = (keep: number, inspectOnly = false) =>
    s.invoke({
      kind: "rewind",
      capability: "rollbackRounds",
      deliveryId: fresh.delivery(),
      roots: ["root-1", "root-2", "root-3"].map(root),
      keep,
      inspectOnly,
    });
  expect<unknown>(await rewind(1, true)).toMatchObject({
    value: { kind: "rewind", outcome: "unknown" },
  });
  expect<unknown>(await rewind(1)).toMatchObject({
    value: { kind: "rewind", outcome: "succeeded" },
  });
  expect(await users(session)).toEqual(items.slice(0, 1));
  const writes = (await peer.state()).writes;
  expect(writes["revert.stage:" + session]).toBe(1);
  expect(writes["revert.stage.files=false:" + session]).toBe(1);
  expect(writes["revert.commit:" + session]).toBe(1);
  expect<unknown>(await rewind(1, true)).toMatchObject({ value: { outcome: "succeeded" } });
  expect<unknown>(await rewind(1)).toMatchObject({ value: { outcome: "succeeded" } });
  expect((await peer.state()).writes["revert.stage:" + session]).toBe(1);
  expect(await users(child)).toEqual(items.slice(0, 2));
}, 60_000);

test("The instance reads its account, models, quota and sessions, and signs in", async () => {
  site = await openOpenCodeSite({
    variables: seeded,
    model: { id: "model-b", options: { variant: "high" } },
  });
  const peer = site.peer,
    probe = await site.probe(),
    driver = probe.driver(0);
  const instance = <C extends Parameters<typeof driver.invokeInstance>[1]>(command: C) => {
    const support = probe.declaration.matrix[command.capability as CapabilityId];
    if (support.kind === "unsupported") throw Error("Unsupported " + command.capability);
    return driver.invokeInstance(
      { capabilityVersion: probe.declaration.version, support },
      command,
    );
  };
  const deliveryId = fresh.delivery();
  const auth = await instance({
    kind: "service",
    capability: "checkAuthentication",
    deliveryId,
    request: { kind: "checkAuthentication" },
  });
  expect(auth).toMatchObject({
    kind: "ok",
    value: { result: { status: { state: "yes" }, account: "sample:sample" } },
  });
  expect(JSON.stringify(auth)).not.toContain("secret");
  const catalog = await instance({
    kind: "service",
    capability: "listModels",
    deliveryId,
    request: { kind: "listModels" },
  });
  expect(catalog).toMatchObject({
    value: {
      result: {
        models: [
          { id: "model-a", isDefault: true, options: {}, contextWindowTokens: 128000 },
          { id: "model-b", options: { variant: { kind: "enum", values: ["high"] } } },
        ],
      },
    },
  });
  expect(probe.selectModel({ id: "model-b", options: { variant: "high" } })).toEqual({
    id: "model-b",
    options: { variant: "high" },
  });
  expect(probe.selectModel({ id: "model-b", options: { variant: "low" } })).toBeNull();
  expect(probe.selectModel({ id: "model-z", options: {} })).toBeNull();
  const before = Date.now();
  const quota = await instance({
    kind: "service",
    capability: "reportQuota",
    deliveryId,
    request: { kind: "quota" },
  });
  if (quota.kind !== "ok") throw Error("No quota");
  expect(quota.value.result).toMatchObject({
    account: probe.quotaAccount,
    mode: "full",
    windows: [
      {
        id: "rolling",
        unit: "percent",
        durationMinutes: 300,
        used: 25,
        remaining: 75,
        usedAmount: 25,
        limitAmount: 100,
      },
      {
        id: "weekly",
        durationMinutes: 10080,
        used: 25,
        remaining: 75,
        resetAt: null,
        usedAmount: 1,
        limitAmount: 4,
      },
    ],
  });
  const reset = quota.value.result.windows[0]?.resetAt ?? 0;
  expect(reset).toBeGreaterThanOrEqual(before + 60_000);
  expect(reset).toBeLessThanOrEqual(Date.now() + 60_000);

  const s = await site.open(probe),
    session = s.nativeSessionId;
  await deliver(s);
  const kinds = site.control.journal.items.map((n) => n.kind + ":" + (n.id ?? ""));
  expect(kinds.indexOf("modelApplied:model-b#high")).toBeGreaterThan(-1);
  expect(kinds.indexOf("modelApplied:model-b#high")).toBeLessThan(
    kinds.findIndex((k) => k.startsWith("postSeen:")),
  );
  const change = (model: { id: string; options: Record<string, string> }) =>
    s.invoke({
      kind: "service",
      capability: "changeModel",
      deliveryId: fresh.delivery(),
      request: { kind: "changeModel", model },
    });
  expect<unknown>(await change({ id: "model-a", options: {} })).toEqual({
    kind: "ok",
    value: {
      kind: "service",
      result: { model: { id: "model-a", options: {} }, effectiveAt: "nextTurn" },
    },
  });
  expect(await change({ id: "model-z", options: {} })).toMatchObject({
    kind: "rejected",
    reason: "operationRejected",
  });
  expect((await peer.state()).sessions[session]).toMatchObject({
    model: { id: "model-a", variant: null },
  });
  await change({ id: "model-b", options: {} });
  expect(
    await s.invoke({
      kind: "service",
      capability: "setModelOptions",
      deliveryId: fresh.delivery(),
      request: { kind: "setModelOptions", options: { variant: "high" } },
    }),
  ).toMatchObject({ kind: "ok" });
  expect((await peer.state()).sessions[session]).toMatchObject({
    model: { id: "model-b", variant: "high" },
  });

  const discovery = {
    kind: "discover" as const,
    instance: { family: "opencode" as const, instanceId: site.instanceId },
    credentialVersion: null,
    projectId: "project" as never,
    canonicalDirectory: site.project,
    cursor: null,
  };
  const listed = await instance({
    kind: "service",
    capability: "readHistory",
    deliveryId,
    request: { ...discovery, session: null },
  });
  expect(listed).toMatchObject({
    value: {
      result: {
        kind: "sessions",
        account: "sample:sample",
        sessions: [{ nativeSessionId: session, directory: site.project, title: "Sample orchard" }],
        next: null,
      },
    },
  });
  await assistant(s, "msg_reply", "msg_parent");
  await peer.set({
    messages: {
      sessionID: session,
      append: true,
      rows: [
        {
          id: "msg_done",
          type: "assistant",
          parentID: "msg_parent",
          parts: [
            { type: "reasoning", ordinal: 0, text: "hidden" },
            { type: "text", ordinal: 1, text: "Amber." },
          ],
        },
      ],
    },
  });
  const paged = await instance({
    kind: "service",
    capability: "readHistory",
    deliveryId,
    request: { ...discovery, session },
  });
  if (paged.kind !== "ok" || paged.value.result.kind !== "messages") throw Error("No messages");
  expect(paged.value.result.messages.map((m) => [m.role, m.text])).toEqual([
    ["user", "Print seed and confirm the label."],
    ["assistant", "Amber."],
  ]);

  const completed = Promise.withResolvers<[string, boolean]>();
  const controller = new AbortController();
  const tracked: Promise<void>[] = [];
  const flow = {
    flowId: "flow-1",
    instanceId: site.instanceId,
    credential: null,
    ownerSessionId: "owner-session",
    expiresAt: Date.now() + 600_000,
    configVersion: "1",
    expectedAccount: "sample:sample",
    interaction: "browser",
  } as never;
  const login = await instance({
    kind: "service",
    capability: "startLogin",
    deliveryId,
    request: {
      kind: "login",
      flow,
      observer: {
        signal: controller.signal,
        authorize: () => true,
        completed: (id, success) => completed.resolve([id, success]),
        disconnected: () => completed.reject(Error("Login polling lost the service")),
        track: (closed) => void tracked.push(closed),
      },
    },
  });
  if (login.kind !== "ok") throw Error("Login did not start: " + login.message);
  const started = login.value.result;
  expect(started.status).toMatchObject({
    kind: "browser",
    url: expect.stringContaining("/authorize/"),
  });
  await peer.set({ attempt: { id: started.nativeLoginId, status: "complete" } });
  expect(await completed.promise).toEqual([started.nativeLoginId, true]);
  await Promise.all(tracked);
  expect((await peer.state()).writes["oauth.connect:sample"]).toBe(1);
  controller.abort();
}, 60_000);

test("A service without the experimental tool route still runs the turn", async () => {
  site = await openOpenCodeSite({ variables: { ...seeded, PEER_NO_MCP: "1" } });
  const s = await site.open(await site.probe());
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const configuration = {
    environmentId: "environment",
    instanceId: "host-instance",
    attemptId: s.attemptId,
    endpoint: "ws://127.0.0.1:9/tools",
    signer: { kind: "executor", principalId: "executor-principal", keyId: "executor-key" },
    privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
  expect<unknown>(
    await s.invoke({
      kind: "service",
      capability: "provideTools",
      deliveryId: fresh.delivery(),
      request: { kind: "provideTools", tools: [{ name: "inspectCheckout", configuration }] },
    }),
  ).toEqual({
    kind: "ok",
    value: { kind: "service", result: { registered: false, connection: null, tools: [] } },
  });
  const input = await deliver(s);
  expect((await s.kind("deliveryReceived")).receipt).toMatchObject({ itemId: input.itemId });
}, 60_000);

test("A provided tool is called through a signed connection of this attempt", async () => {
  site = await openOpenCodeSite({ variables: seeded });
  const peer = site.peer,
    s = await site.open(await site.probe());
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signer = { kind: "executor", principalId: "executor-principal", keyId: "executor-key" };
  const requests: Record<string, unknown>[] = [];
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, server) =>
      server.upgrade(request) ? undefined : new Response(null, { status: 400 }),
    websocket: {
      open(ws) {
        ws.send(
          JSON.stringify({
            environmentId: "environment",
            instanceId: "host-instance",
            connectionId: "connection",
            challengeId: "challenge-id",
            challenge: "challenge",
          }),
        );
      },
      message(ws, raw) {
        const { signature, ...body } = v.parse(
          v.looseObject({ signature: v.string(), commandId: v.string() }),
          JSON.parse(String(raw)),
        );
        const valid = verify(
          "sha256",
          Buffer.from(canonicalJson(body)),
          { key: keys.publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature, "base64url"),
        );
        requests.push({ ...body, valid });
        ws.send(
          JSON.stringify({
            kind: "rejected",
            commandId: body.commandId,
            failure: { kind: valid ? "notFound" : "invalidState" },
          }),
        );
      },
    },
  });
  try {
    const configuration = {
      environmentId: "environment",
      instanceId: "host-instance",
      attemptId: s.attemptId,
      endpoint: `ws://127.0.0.1:${listener.port}/tools`,
      signer,
      privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    const provided = await s.invoke({
      kind: "service",
      capability: "provideTools",
      deliveryId: fresh.delivery(),
      request: {
        kind: "provideTools",
        tools: ["inspectCheckout", "sendInput"].map((name) => ({ name, configuration })),
      },
    });
    expect<unknown>(provided).toEqual({
      kind: "ok",
      value: {
        kind: "service",
        result: {
          registered: true,
          connection: "connected",
          tools: ["inspectCheckout", "sendInput"],
        },
      },
    });
    expect((await peer.state()).mcp).toEqual(["kraka"]);
    const commandId = crypto.randomUUID();
    const response = await peer.control("mcp-call", {
      server: "kraka",
      name: "inspectCheckout",
      arguments: { commandId, payload: { threadId: "thread" } },
    });
    const called = v.parse(
      v.object({
        listed: v.object({ result: v.object({ tools: v.array(v.object({ name: v.string() })) }) }),
        called: v.object({
          result: v.object({ structuredContent: v.unknown(), isError: v.boolean() }),
        }),
      }),
      await response.json(),
    );
    expect(called.listed.result.tools.map((tool) => tool.name)).toEqual([
      "inspectCheckout",
      "sendInput",
    ]);
    expect(called.called.result).toEqual({
      structuredContent: { kind: "rejected", commandId, failure: { kind: "notFound" } },
      isError: true,
    });
    expect(requests).toMatchObject([
      {
        valid: true,
        method: "thread.inspectCheckout",
        commandId,
        signer,
        sequence: 1,
        connectionId: "connection",
        challenge: "challenge",
        payload: { threadId: "thread" },
      },
    ]);
    const unknown = await peer.control("mcp-call", {
      server: "kraka",
      name: "launchChildren",
      arguments: { commandId: crypto.randomUUID(), payload: {} },
    });
    expect(await unknown.json()).toMatchObject({ called: { error: { message: "Unknown tool" } } });
    expect(requests).toHaveLength(1);
  } finally {
    await s.close();
    await listener.stop(true);
  }
}, 60_000);
