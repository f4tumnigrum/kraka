import { expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  transitionContextOperation,
  type AdapterAttachment,
  type AdapterCommand,
  type AdapterEventEnvelope,
} from "@kraka/environment";
import {
  AttachmentIdSchema,
  AttemptIdSchema,
  CAPABILITY_IDS,
  ContextOperationSchema,
  ContextTransferIdSchema,
  DeliveryIdSchema,
  EnvironmentIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
  RoundIdSchema,
  ThreadIdSchema,
  canonicalJson,
  type CapabilityId,
  type ContextOperation,
  type ContextOperationObservation,
} from "@kraka/protocol";
import type { AcpConnection, AcpTransport } from "./acp";
import { createAcpAdapter } from "./adapter";
import { acpAttachmentBlocks, acpAttachmentCarrier } from "./attachments";
import { planManualCompact } from "./compact";
import { discoverAcpHistory } from "./history";
import { acpDeclaration, manualCompactMethod, negotiate, type AcpNegotiation } from "./negotiation";
import { AcpToolBridge } from "./tools-bridge";
import { acpToolRelayVariable } from "./tools-relay";
import { emptyCompactions, translateAcpClear, translateAcpCompaction } from "./translate";

type Frame = {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
};
const frameSchema = v.custom<Frame>((value) => typeof value === "object" && value !== null);
const id = <S extends v.GenericSchema>(schema: S, value: string = crypto.randomUUID()) =>
  v.parse(schema, value);
const instance = { family: "acp" as const, instanceId: id(ExecutorInstanceIdSchema, "generic") };
const cwd = process.platform === "win32" ? "C:\\workspace" : "/workspace";
const launch = { command: "agent", args: [], workingDirectory: cwd, environment: {} };
const setup = {
  workingDirectory: cwd,
  additionalDirectories: [],
  environment: {},
  model: { id: "default", options: {} },
  permission: { ceiling: "ask" as const, selected: "ask" as const },
};
const update = (sessionId: string, body: object) => ({
  jsonrpc: "2.0",
  method: "session/update",
  params: { sessionId, update: body },
});

/** An in-memory agent. `answer` returns the frames it writes for one line it read. */
function agent(
  capabilities: object,
  answer: (frame: Frame, push: (frame: unknown) => void) => unknown[] | null = () => null,
) {
  const sent: Frame[] = [];
  let sessions = 0;
  const controllers: ReadableStreamDefaultController<unknown>[] = [];
  const connections = new WeakMap<object, ReadableStreamDefaultController<unknown>>();
  const push = (frame: unknown) => controllers.at(-1)?.enqueue(frame);
  const transport: AcpTransport<AcpConnection> = {
    async open() {
      const connection = { connection: {} };
      const inbox = new ReadableStream<unknown>({
        start(controller) {
          controllers.push(controller);
          connections.set(connection, controller);
        },
      });
      streams.set(connection, inbox);
      return { kind: "ok", value: connection };
    },
    async send(connection, raw) {
      const frame = v.parse(frameSchema, raw);
      sent.push(frame);
      const reply = (value: unknown) => connections.get(connection)?.enqueue(value);
      const custom = answer(frame, reply);
      if (custom) for (const item of custom) reply(item);
      else if (frame.method === "initialize")
        reply({
          jsonrpc: "2.0",
          id: frame.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: capabilities,
            agentInfo: { name: "unit-agent", version: "1.0.0" },
          },
        });
      else if (frame.method === "session/new")
        reply({ jsonrpc: "2.0", id: frame.id, result: { sessionId: `session-${++sessions}` } });
      else if (frame.id !== undefined && frame.method && frame.method !== "session/prompt")
        reply({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "Not found" } });
      return { kind: "ok", value: undefined };
    },
    async *frames(connection) {
      const inbox = streams.get(connection);
      if (!inbox) throw Error("Unknown connection");
      let n = 0;
      for await (const frame of inbox) yield { cursor: String(++n), frame };
    },
    async close(connection) {
      try {
        connections.get(connection)?.close();
      } catch {
        /* Already closed. */
      }
      return { kind: "ok", value: undefined };
    },
  };
  const streams = new WeakMap<object, ReadableStream<unknown>>();
  return {
    transport,
    sent,
    push,
    methods: () => sent.flatMap((f) => (f.method ? [f.method] : [])),
  };
}
function negotiated(capabilities: Parameters<typeof negotiate>[0]["agentCapabilities"]) {
  return negotiate({ agentCapabilities: capabilities, authMethods: [] });
}
const baseline = negotiated({ loadSession: false });
const capable = negotiated({
  loadSession: true,
  promptCapabilities: { image: true, embeddedContext: false },
  sessionCapabilities: { list: {} },
  _meta: { "kraka.dev": { manualCompact: {} } },
});
async function session(
  peer: ReturnType<typeof agent>,
  negotiation: AcpNegotiation,
  options: { resume?: string; purpose?: "clear"; controlWait?: number } = {},
) {
  const declaration = acpDeclaration(negotiation, 1);
  const adapter = createAcpAdapter(peer.transport, {
    instance,
    launch,
    declaration,
    previousEpoch: 0,
    controlWait: options.controlWait ?? 10000,
  });
  const attemptId = id(AttemptIdSchema);
  const opened = await adapter.open({
    instance,
    resume: options.resume ? id(NativeSessionIdSchema, options.resume) : null,
    attemptId,
    setup: { ...setup, ...(options.purpose && { purpose: options.purpose }) },
  });
  if (opened.kind !== "ok") throw Error("Session rejected: " + opened.reason);
  const events = adapter.events(opened.value, null)[Symbol.asyncIterator]();
  const seen: AdapterEventEnvelope<"acp">[] = [];
  return {
    adapter,
    declaration,
    attemptId,
    session: opened.value,
    handle: opened.value.handle,
    seen,
    async next() {
      const item = await events.next();
      if (item.done) throw Error("Event stream ended");
      seen.push(item.value);
      return item.value.payload;
    },
    invoke<C extends AdapterCommand>(command: C) {
      const support = declaration.matrix[v.parse(v.picklist(CAPABILITY_IDS), command.capability)];
      return adapter.invoke(
        opened.value,
        {
          ...instance,
          capabilityVersion: declaration.version,
          capability: command.capability,
          support: support.kind === "unsupported" ? { kind: "native" } : support,
        },
        command,
      );
    },
    close: () => adapter.close(opened.value, "finished"),
  };
}
const input = (text: string, attachments: AdapterAttachment["reference"][] = []) => ({
  id: id(MessageIdSchema),
  text,
  references: [],
  attachments,
});

test("A missing optional boolean is false and an empty object enables its capability", () => {
  expect(negotiated({ loadSession: false })).toMatchObject({
    list: false,
    load: false,
    resume: false,
    image: false,
    embeddedContext: false,
    manualCompact: null,
  });
  const peer = v.parse(
    v.object({ agentCapabilities: v.any(), authMethods: v.optional(v.array(v.any()), []) }),
    {
      agentCapabilities: {
        loadSession: false,
        sessionCapabilities: { resume: {}, list: {} },
        promptCapabilities: { image: false, embeddedContext: true },
        // An unregistered vendor entry and a malformed registered one raise nothing.
        _meta: { "other.vendor": { manualCompact: {} }, "kraka.dev": { manualCompact: true } },
      },
    },
  );
  expect(negotiate(peer)).toMatchObject({
    list: true,
    load: false,
    resume: true,
    image: false,
    embeddedContext: true,
    manualCompact: null,
  });
  expect(capable.manualCompact).toEqual({ instructions: false });
}, 30000);

test("Every one of the 46 rows carries a loss or a reason for each profile", () => {
  for (const negotiation of [capable, baseline, null]) {
    const { matrix } = acpDeclaration(negotiation, 1);
    expect(Object.keys(matrix)).toEqual([...CAPABILITY_IDS]);
    expect(Object.keys(matrix)).toHaveLength(46);
    for (const row of Object.values(matrix))
      if (row.kind !== "native") expect(row.reason.length).toBeGreaterThan(20);
  }
  const kinds = (n: AcpNegotiation | null, keys: CapabilityId[]) =>
    keys.map((key) => acpDeclaration(n, 1).matrix[key].kind);
  const negotiatedRows: CapabilityId[] = [
    "resumeSessionAfterProcessExit",
    "resumeSessionAfterHostRestart",
    "submitImageInput",
    "compactContext",
    "readHistory",
  ];
  expect(kinds(capable, negotiatedRows)).toEqual([
    "native",
    "substitute",
    "native",
    "native",
    "native",
  ]);
  expect(kinds(baseline, negotiatedRows)).toEqual(Array(5).fill("unsupported"));
  const shared: CapabilityId[] = [
    "startSession",
    "submitTextInput",
    "submitFileInput",
    "queueNextInput",
    "selectPermissionMode",
    "declareSandboxEnforcement",
    "forkAtRound",
    "rollbackRounds",
    "clearSession",
    "classifyErrors",
    "provideTools",
  ];
  const expected: string[] = [
    "native",
    "native",
    "native",
    "substitute",
    "substitute",
    "substitute",
    "substitute",
    "unsupported",
    "native",
    "substitute",
    "native",
  ];
  expect<string[]>(kinds(capable, shared)).toEqual(expected);
  expect<string[]>(kinds(baseline, shared)).toEqual(expected);
  // A resume-only peer cannot supply history: listing and loading are separate promises.
  const resumeOnly = acpDeclaration(
    negotiated({ loadSession: false, sessionCapabilities: { resume: {} } }),
    1,
  );
  expect(resumeOnly.matrix.resumeSessionAfterProcessExit.kind).toBe("native");
  expect(resumeOnly.matrix.readHistory).toMatchObject({
    kind: "unsupported",
    reason: expect.stringContaining("neither session/list nor session/load"),
  });
  expect(acpDeclaration(null, 1).matrix.startSession.kind).toBe("unsupported");
}, 30000);

test("A listed command needs a completion condition.", async () => {
  // The peer names a compact command and compacts on its own, but offers no manual operation.
  const peer = agent({});
  const s = await session(peer, baseline);
  const sessionId = String(s.session.nativeSessionId);
  try {
    const delivery = id(DeliveryIdSchema);
    await s.invoke({
      kind: "deliverInput",
      capability: "submitTextInput",
      deliveryId: delivery,
      attemptId: s.attemptId,
      input: input("Summarize the last reading."),
    });
    peer.push(
      update(sessionId, {
        sessionUpdate: "available_commands_update",
        availableCommands: [{ name: "compact", description: "Compact the conversation" }],
      }),
    );
    for (const status of ["in_progress", "completed"])
      peer.push(
        update(sessionId, { sessionUpdate: "compaction_update", compactionId: "auto", status }),
      );
    const prompt = peer.sent.find((f) => f.method === "session/prompt");
    peer.push({ jsonrpc: "2.0", id: prompt?.id, result: { stopReason: "end_turn" } });
    const payloads = [await s.next(), await s.next(), await s.next(), await s.next()];
    // The automatic compaction is session activity. The prompt's own result ends only the round.
    expect(payloads.map((p) => p.kind)).toEqual([
      "sessionObservation",
      "sessionObservation",
      "deliveryReceived",
      "roundEnded",
    ]);
    expect(s.handle.commands.map((c) => c.name)).toEqual(["compact"]);
    const plan = planManualCompact({
      binding: { ...instance, nativeSessionId: s.session.nativeSessionId, epoch: 1 },
      permit: {
        instanceId: instance.instanceId,
        capability: "compactContext",
        support: { kind: "native" },
      },
      commands: s.handle.commands,
      extension: s.handle.negotiation.manualCompact,
      instructions: null,
      selectedFallback: null,
    });
    expect(plan).toMatchObject({
      kind: "refused",
      reason: "unsupported",
      message: expect.stringContaining("/compact"),
    });
    expect(s.declaration.matrix.compactContext.kind).toBe("unsupported");
    const refused = await s.adapter.invoke(
      s.session,
      {
        ...instance,
        capabilityVersion: s.declaration.version,
        capability: "compactContext",
        support: { kind: "native" },
      },
      {
        kind: "service",
        capability: "compactContext",
        deliveryId: id(DeliveryIdSchema),
        request: { kind: "compact", instructions: null, threadId: id(ThreadIdSchema) },
      },
    );
    expect(refused).toMatchObject({ kind: "rejected", reason: "unsupported" });
    // Nothing manual was written, and no update was published as a manual result.
    expect(peer.methods()).toEqual(["initialize", "session/new", "session/prompt"]);
    expect(s.seen.some((e) => e.payload.kind === "contextOperation")).toBe(false);
  } finally {
    await s.close();
  }
  // A summary handoff is a substitute only when the user enabled it, and it names its loss.
  const permit = { instanceId: instance.instanceId, capability: "compactContext" as const };
  const binding = { ...instance, nativeSessionId: id(NativeSessionIdSchema, "s"), epoch: 1 };
  expect(
    planManualCompact({
      binding,
      permit: { ...permit, support: { kind: "substitute", reason: "summary handoff" } },
      commands: [],
      extension: null,
      instructions: null,
      selectedFallback: "summaryHandoff",
    }),
  ).toMatchObject({ kind: "substitute", loss: expect.stringContaining("hidden context") });
  // Instructions the extension does not take are refused before any write.
  expect(
    planManualCompact({
      binding,
      permit: { ...permit, support: { kind: "native" } },
      commands: [],
      extension: { instructions: false },
      instructions: "Keep the dates.",
      selectedFallback: null,
    }),
  ).toMatchObject({ kind: "refused", reason: "unsupported" });
  // An automatic summary cannot be assigned to a pending manual operation of another ID.
  const pending = translateAcpCompaction(
    {
      kind: "requested",
      compactionId: "manual",
      deliveryId: id(DeliveryIdSchema),
      threadId: id(ThreadIdSchema),
    },
    emptyCompactions(binding.nativeSessionId),
  ).state;
  const automatic = translateAcpCompaction(
    {
      kind: "update",
      sessionId: binding.nativeSessionId,
      compactionId: "sample-summary",
      status: "completed",
      summary: "automatic",
      firstKeptEntryId: null,
      reason: null,
      observedAt: 5,
      sourceId: "a",
    },
    pending,
  );
  expect(automatic.result).toBeNull();
  expect(automatic.state.pending).toHaveLength(1);
  expect(automatic.events.map((e) => e.kind)).toEqual(["sessionObservation"]);
}, 30000);

test("A missing image capability does not discard an attachment.", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kraka-acp-unit-"));
  try {
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2kAAAAASUVORK5CYII=",
      "base64",
    );
    const path = join(dir, "image");
    writeFileSync(path, bytes);
    const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const reference = {
      kind: "image" as const,
      id: id(AttachmentIdSchema),
      version: id(ObjectVersionSchema, "1"),
    };
    const carrier = { reference, path, mediaType: "image/png", byteLength: bytes.length, digest };
    // The text-only peer has no accessible link for an image, so the input is refused whole.
    const text = agent({});
    const refusedSession = await session(text, baseline);
    try {
      expect(acpAttachmentCarrier(carrier, baseline)).toMatchObject({
        kind: "omitted",
        reason: expect.stringContaining("image"),
      });
      for (const capability of ["submitTextInput", "submitImageInput"] as const) {
        const refused = await refusedSession.adapter.invoke(
          refusedSession.session,
          { ...instance, capabilityVersion: 1, capability, support: { kind: "native" } },
          {
            kind: "deliverInput",
            capability,
            deliveryId: id(DeliveryIdSchema),
            attemptId: refusedSession.attemptId,
            input: input("Describe this picture.", [reference]),
            carriers: [carrier],
          },
        );
        expect(refused).toMatchObject({
          kind: "rejected",
          reason: "unsupported",
          message: expect.stringMatching(/image|carrier/i),
        });
      }
      // No truncated prompt reached the peer.
      expect(text.methods()).toEqual(["initialize", "session/new"]);
    } finally {
      await refusedSession.close();
    }
    // The capable peer receives the stored bytes, unchanged.
    const image = agent({ promptCapabilities: { image: true } });
    const sent = await session(image, capable);
    try {
      expect(
        await sent.invoke({
          kind: "deliverInput",
          capability: "submitImageInput",
          deliveryId: id(DeliveryIdSchema),
          attemptId: sent.attemptId,
          input: input("Describe this picture.", [reference]),
          carriers: [carrier],
        }),
      ).toMatchObject({ kind: "ok" });
      const prompt = image.sent.find((f) => f.method === "session/prompt");
      expect(prompt?.params?.prompt).toEqual([
        { type: "text", text: "Describe this picture." },
        { type: "image", mimeType: "image/png", data: bytes.toString("base64") },
      ]);
      expect(acpAttachmentCarrier(carrier, capable)).toEqual({
        kind: "bytes",
        digest,
        byteLength: bytes.length,
      });
    } finally {
      await sent.close();
    }
    // A file travels as a resource link on any peer, with the limitation recorded as a path.
    const file = {
      ...carrier,
      reference: { ...reference, kind: "file" as const },
      mediaType: "application/pdf",
    };
    expect(acpAttachmentCarrier(file, baseline)).toEqual({ kind: "executorPath", path, digest });
    const linked = await acpAttachmentBlocks({ attachments: [file.reference] }, [file], baseline);
    expect(linked).toMatchObject({
      kind: "ok",
      blocks: [{ type: "resource_link", mimeType: "application/pdf", size: bytes.length }],
    });
    // Embedded context carries the bytes themselves.
    const embedding = { image: false, embeddedContext: true };
    expect(
      await acpAttachmentBlocks({ attachments: [file.reference] }, [file], embedding),
    ).toMatchObject({
      kind: "ok",
      blocks: [{ type: "resource", resource: { blob: bytes.toString("base64") } }],
    });
    // Bytes that no longer match the upload are never sent.
    writeFileSync(path, Buffer.from(bytes).fill(0));
    expect(
      await acpAttachmentBlocks({ attachments: [reference] }, [carrier], capable),
    ).toMatchObject({
      kind: "refused",
      message: expect.stringContaining("digest"),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("Loading history cannot reopen an approval.", async () => {
  const saved = "saved-session";
  const replay = [
    update(saved, {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: "Run the old command." },
      messageId: "u1",
    }),
    update(saved, {
      sessionUpdate: "tool_call",
      toolCallId: "old-tool",
      status: "pending",
      title: "rm -rf build",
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
    update(saved, {
      sessionUpdate: "tool_call_update",
      toolCallId: "old-tool",
      status: "completed",
    }),
    update(saved, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Done earlier." },
      messageId: "a1",
    }),
  ];
  const peer = agent({ loadSession: true, sessionCapabilities: { list: {} } }, (frame) => {
    if (frame.method === "session/load")
      return [...replay, { jsonrpc: "2.0", id: frame.id, result: {} }];
    if (frame.method === "session/list")
      return [{ jsonrpc: "2.0", id: frame.id, result: { sessions: [{ sessionId: saved, cwd }] } }];
    return null;
  });
  const loaded = negotiated({ loadSession: true, sessionCapabilities: { list: {} } });
  const s = await session(peer, loaded, { resume: saved });
  try {
    // History loading is tracked apart from live prompts and approvals.
    expect(s.handle.history).toEqual({ replayed: 4, cursor: expect.any(String) });
    expect(s.handle.operations).toEqual({ prompt: null, compact: [], clear: null });
    // The replayed permission request was answered as not supported, never opened and never run.
    expect(peer.sent.find((f) => f.id === 91 && !f.method)).toMatchObject({
      error: { code: -32601 },
    });
    const requestId = v.parse(
      v.custom<Parameters<typeof s.handle.available>[0]>(() => true),
      JSON.stringify(["in", 91]),
    );
    expect(s.handle.available(requestId)).toBe(false);
    const answer = await s.invoke({
      kind: "deliverAnswer",
      capability: "answerApprovalChoices",
      deliveryId: id(DeliveryIdSchema),
      attemptId: s.attemptId,
      requestId,
      answer: { kind: "decision", choiceKey: "once" } as never,
      reply: { kind: "approval", choiceKey: "once", decision: "allow", scope: "once" },
    });
    expect(answer).toMatchObject({ kind: "rejected", reason: "requestExpired" });
    await s.close();
    // The closed stream held no live request, tool or content event from the replay.
    const rest: string[] = [];
    for await (const event of s.adapter.events(s.session, null)) rest.push(event.payload.kind);
    expect(rest).toEqual([]);
    expect(peer.methods()).toEqual(["initialize", "session/load"]);
  } finally {
    await s.close();
  }
  // The device reads the same history as visible messages only.
  const page = await discoverAcpHistory(peer.transport, launch, {
    kind: "discover",
    instance,
    credentialVersion: null,
    projectId: v.parse(
      v.custom<never>(() => true),
      "project",
    ),
    canonicalDirectory: cwd,
    cursor: null,
    session: id(NativeSessionIdSchema, saved),
  });
  if (page.kind !== "ok" || page.value.kind !== "messages") throw Error("History was not read");
  expect(page.value.messages.map((m) => [m.id, m.role, m.text])).toEqual([
    ["u1", "user", "Run the old command."],
    ["a1", "assistant", "Done earlier."],
  ]);
  expect(peer.methods()).not.toContain("session/prompt");
  expect(peer.methods()).not.toContain("session/new");
}, 30000);

test("Late evidence settles only the original operation.", async () => {
  const threadId = id(ThreadIdSchema),
    deliveryId = id(DeliveryIdSchema);
  const fresh = id(NativeSessionIdSchema, "fresh-session");
  const cases = [
    {
      action: "compact" as const,
      success: {
        kind: "completed" as const,
        completedAt: 30,
        summary: "Kept the dates.",
        firstKeptEntryId: "e7",
      },
      conflict: {
        kind: "completed" as const,
        completedAt: 31,
        summary: "Another summary.",
        firstKeptEntryId: "e7",
      },
    },
    {
      action: "clear" as const,
      success: { kind: "completed" as const, completedAt: 30, nativeSessionId: fresh },
      conflict: {
        kind: "completed" as const,
        completedAt: 31,
        nativeSessionId: id(NativeSessionIdSchema, "another-session"),
      },
    },
  ];
  for (const item of cases) {
    const observe = (state: object, target: object = {}) =>
      v.parse(
        v.custom<ContextOperationObservation>(() => true),
        { action: item.action, threadId, deliveryId, state, ...target },
      );
    const accepted: ContextOperation = v.parse(ContextOperationSchema, {
      action: item.action,
      threadId,
      deliveryId,
      version: "1",
      state: { kind: "accepted", acceptedAt: 10 },
    });
    const step = (current: ContextOperation, observation: ContextOperationObservation) => {
      const next = transitionContextOperation(current, observation);
      if (next.kind !== "ok") throw Error("Rejected: " + next.reason);
      return next.value;
    };
    const unknown = step(accepted, observe({ kind: "unknown", observedAt: 20 }));
    expect(unknown).toMatchObject({ version: "2", state: { kind: "unknown", acceptedAt: 10 } });
    // A transition time before acceptance is refused.
    expect(
      transitionContextOperation(accepted, observe({ kind: "unknown", observedAt: 9 })),
    ).toMatchObject({
      kind: "rejected",
      reason: "invalidState",
    });
    for (const terminal of [
      item.success,
      { kind: "failed" as const, failedAt: 30, reason: "operationRejected" },
    ]) {
      const settled = step(unknown, observe(terminal));
      expect(settled).toMatchObject({
        deliveryId,
        version: "3",
        state: { ...terminal, acceptedAt: 10 },
      });
      // An identical replay keeps the first result and its version.
      expect(step(settled, observe(terminal))).toBe(settled);
      const rejected = [
        [
          terminal.kind === "failed"
            ? observe({ ...terminal, reason: "unsupported" })
            : observe(item.conflict),
          "idConflict",
        ],
        [
          terminal.kind === "failed"
            ? observe(item.success)
            : observe({ kind: "failed", failedAt: 40, reason: "operationRejected" }),
          "idConflict",
        ],
        [observe(terminal, { threadId: id(ThreadIdSchema) }), "wrongDelivery"],
        [observe(terminal, { deliveryId: id(DeliveryIdSchema) }), "wrongDelivery"],
      ] as const;
      for (const [observation, reason] of rejected)
        expect(transitionContextOperation(settled, observation)).toMatchObject({
          kind: "rejected",
          reason,
        });
      // One unchanged terminal result reads back after the rejected updates.
      expect(step(settled, observe(terminal))).toEqual(settled);
    }
  }

  // The adapter keeps the proved condition with the pending delivery through a lost reply.
  const peer = agent({ _meta: { "kraka.dev": { manualCompact: {} } } }, (frame) =>
    frame.method === manualCompactMethod ? [] : null,
  );
  const s = await session(peer, capable, { controlWait: 50 });
  const sessionId = String(s.session.nativeSessionId);
  try {
    const compact = await s.invoke({
      kind: "service",
      capability: "compactContext",
      deliveryId,
      request: { kind: "compact", instructions: null, threadId },
    });
    if (compact.kind !== "ok") throw Error("Compact rejected");
    expect(compact.value.result).toMatchObject({
      action: "compact",
      deliveryId,
      state: { kind: "unknown" },
    });
    const request = peer.sent.find((f) => f.method === manualCompactMethod);
    expect(request?.params).toEqual({ sessionId, compactionId: deliveryId, instructions: null });
    expect(s.handle.operations.compact).toEqual([deliveryId]);
    // An unrelated automatic compaction leaves it open. A foreign session's proof does too.
    peer.push(
      update(sessionId, {
        sessionUpdate: "compaction_update",
        compactionId: "auto",
        status: "completed",
      }),
    );
    peer.push(
      update("other", {
        sessionUpdate: "compaction_update",
        compactionId: deliveryId,
        status: "completed",
      }),
    );
    expect((await s.next()).kind).toBe("sessionObservation");
    expect(s.handle.operations.compact).toEqual([deliveryId]);
    // The matching proof arrives twice. It settles the delivery once.
    const proof = update(sessionId, {
      sessionUpdate: "compaction_update",
      compactionId: deliveryId,
      status: "completed",
      summary: "Kept the dates.",
    });
    peer.push(proof);
    peer.push(proof);
    const late = await s.next();
    expect(late).toMatchObject({
      kind: "contextOperation",
      result: {
        action: "compact",
        threadId,
        deliveryId,
        state: { kind: "completed", summary: "Kept the dates.", firstKeptEntryId: null },
      },
    });
    expect(s.handle.operations.compact).toEqual([]);
    // A repeated delivery ID is never written a second time.
    expect(
      await s.invoke({
        kind: "service",
        capability: "compactContext",
        deliveryId,
        request: { kind: "compact", instructions: null, threadId },
      }),
    ).toMatchObject({ kind: "rejected", reason: "unsafeToRetry" });
    expect(peer.methods().filter((m) => m === manualCompactMethod)).toHaveLength(1);
    await s.close();
    const rest: string[] = [];
    for await (const event of s.adapter.events(s.session, null)) rest.push(event.payload.kind);
    expect(rest).toEqual([]);
  } finally {
    await s.close();
  }
}, 30000);

test("Clear asks the same connection for a different nonempty session", async () => {
  const threadId = id(ThreadIdSchema);
  const bound = {
    sessionId: id(NativeSessionIdSchema, "old"),
    threadId,
    deliveryId: id(DeliveryIdSchema),
  };
  expect(
    translateAcpClear({ sessionId: id(NativeSessionIdSchema, "new"), observedAt: 7 }, bound).state,
  ).toEqual({
    kind: "completed",
    completedAt: 7,
    nativeSessionId: id(NativeSessionIdSchema, "new"),
  });
  for (const sessionId of [bound.sessionId, null])
    expect(translateAcpClear({ sessionId, observedAt: 7 }, bound).state).toEqual({
      kind: "failed",
      failedAt: 7,
      reason: "invalidNativeSession",
    });
  expect(translateAcpClear({ code: -32000, observedAt: 7 }, bound).state).toMatchObject({
    kind: "failed",
    reason: "notAuthenticated",
  });
  // The baseline peer cannot resume, and a clear does not need it to.
  let held: Frame | null = null;
  const peer = agent({}, (frame) => {
    if (frame.method !== "session/new") return null;
    held = frame;
    return [];
  });
  const s = await session(peer, baseline, { resume: "old", purpose: "clear", controlWait: 50 });
  try {
    expect(peer.methods()).toEqual(["initialize"]);
    const deliveryId = id(DeliveryIdSchema);
    const clear = await s.invoke({
      kind: "nativeAction",
      capability: "clearSession",
      action: "clear",
      target: null,
      threadId,
      deliveryId,
    });
    // While the reply is held the operation is only accepted.
    expect(clear).toMatchObject({
      kind: "ok",
      value: {
        kind: "contextOperation",
        result: { action: "clear", deliveryId, state: { kind: "accepted" } },
      },
    });
    const request = v.parse(frameSchema, held);
    expect(request.params).toEqual({ cwd, mcpServers: [] });
    expect(s.handle.operations.clear).toBe(deliveryId);
    peer.push({ jsonrpc: "2.0", id: request.id, result: { sessionId: "fresh" } });
    expect(await s.next()).toMatchObject({
      kind: "contextOperation",
      result: {
        action: "clear",
        threadId,
        deliveryId,
        state: { kind: "completed", nativeSessionId: "fresh" },
      },
    });
    expect(peer.methods()).toEqual(["initialize", "session/new"]);
    // A session opened only to clear accepts no prompt.
    expect(
      await s.invoke({
        kind: "deliverInput",
        capability: "submitTextInput",
        deliveryId: id(DeliveryIdSchema),
        attemptId: s.attemptId,
        input: input("hello"),
      }),
    ).toMatchObject({ kind: "rejected", reason: "unsupported" });
  } finally {
    await s.close();
  }
}, 30000);

test("A handoff writes the visible history with the new session's first prompt", async () => {
  const peer = agent({});
  const s = await session(peer, baseline);
  try {
    const transferId = id(ContextTransferIdSchema),
      deliveryId = id(DeliveryIdSchema);
    const environmentId = id(EnvironmentIdSchema);
    const injected = await s.invoke({
      kind: "service",
      capability: "startSession",
      deliveryId,
      request: {
        kind: "handoff",
        transferId,
        source: { environmentId, threadId: id(ThreadIdSchema), roundId: id(RoundIdSchema) },
        messageIds: [],
        history: { coverage: "complete", missingSources: [], omittedItems: 2 },
        entries: [
          {
            id: id(MessageIdSchema),
            version: id(ObjectVersionSchema, "1"),
            role: "user",
            text: "Name the moss.",
          },
          {
            id: id(MessageIdSchema),
            version: id(ObjectVersionSchema, "1"),
            role: "assistant",
            text: "Sphagnum.",
          },
        ],
      },
    });
    expect(injected).toEqual({
      kind: "ok",
      value: {
        kind: "service",
        result: {
          kind: "injected",
          deliveryId,
          transferId,
          nativeSessionId: s.session.nativeSessionId,
        },
      },
    });
    // Nothing is written until the first prompt carries it.
    expect(peer.methods()).toEqual(["initialize", "session/new"]);
    await s.invoke({
      kind: "deliverInput",
      capability: "submitTextInput",
      deliveryId: id(DeliveryIdSchema),
      attemptId: s.attemptId,
      input: input("And the lichen?"),
    });
    const prompt = v.parse(
      v.object({
        prompt: v.tuple([v.object({ text: v.string() }), v.object({ text: v.string() })]),
      }),
      peer.sent.find((f) => f.method === "session/prompt")?.params,
    ).prompt;
    // The substitute states exactly what was left out.
    expect(prompt[0].text).toContain("2 earlier items were left out.");
    expect(prompt[0].text).toContain("Tool state, reasoning and attachments were not carried.");
    expect(prompt[0].text).toContain("User: Name the moss.\n\nAssistant: Sphagnum.");
    expect(prompt[1].text).toBe("And the lichen?");
  } finally {
    await s.close();
  }
}, 30000);

test("A peer that answers Method not found narrows only its own session", async () => {
  const peer = agent({ _meta: { "kraka.dev": { manualCompact: {} } } });
  const s = await session(peer, capable);
  try {
    const threadId = id(ThreadIdSchema);
    const first = await s.invoke({
      kind: "service",
      capability: "compactContext",
      deliveryId: id(DeliveryIdSchema),
      request: { kind: "compact", instructions: null, threadId },
    });
    expect(first).toMatchObject({
      kind: "ok",
      value: { result: { state: { kind: "failed", reason: "unsupported" } } },
    });
    expect(s.handle.declaration().matrix.compactContext).toMatchObject({ kind: "unsupported" });
    expect(s.declaration.matrix.compactContext.kind).toBe("native");
    expect(
      await s.invoke({
        kind: "service",
        capability: "compactContext",
        deliveryId: id(DeliveryIdSchema),
        request: { kind: "compact", instructions: null, threadId },
      }),
    ).toMatchObject({ kind: "rejected", reason: "unsupported" });
    expect(peer.methods().filter((m) => m === manualCompactMethod)).toHaveLength(1);
    // The basic turn still runs on the narrowed session.
    expect(
      await s.invoke({
        kind: "deliverInput",
        capability: "submitTextInput",
        deliveryId: id(DeliveryIdSchema),
        attemptId: s.attemptId,
        input: input("hello"),
      }),
    ).toMatchObject({ kind: "ok" });
  } finally {
    await s.close();
  }
}, 30000);

test("The tool bridge signs each call with the attempt's key and admits only its own relay", async () => {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const environmentId = "environment",
    attemptId = id(AttemptIdSchema);
  const requests: { body: Record<string, unknown>; verified: boolean }[] = [];
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, server) =>
      server.upgrade(request) ? undefined : new Response(null, { status: 400 }),
    websocket: {
      open(ws) {
        ws.send(
          JSON.stringify({
            environmentId,
            instanceId: "host",
            connectionId: "c",
            challengeId: "ch",
            challenge: "nonce",
          }),
        );
      },
      message(ws, data) {
        const { signature, ...body } = v.parse(
          v.looseObject({ signature: v.string(), commandId: v.string() }),
          JSON.parse(String(data)),
        );
        requests.push({
          body,
          verified: verify(
            "sha256",
            Buffer.from(canonicalJson(body)),
            { key: keys.publicKey, dsaEncoding: "ieee-p1363" },
            Buffer.from(signature, "base64url"),
          ),
        });
        ws.send(
          JSON.stringify({
            kind: "rejected",
            commandId: body.commandId,
            failure: { kind: "expired" },
          }),
        );
      },
    },
  });
  const bridge = new AcpToolBridge();
  const lines: Frame[] = [];
  const arrived = { wake: Promise.withResolvers<void>() };
  const connect = async () => {
    const [port] = (bridge.server().env[0]?.value ?? "").split(":");
    let buffer = "";
    return Bun.connect({
      hostname: "127.0.0.1",
      port: Number(port),
      socket: {
        data(_socket, chunk) {
          buffer += chunk.toString("utf8");
          for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
            lines.push(v.parse(frameSchema, JSON.parse(buffer.slice(0, end))));
            buffer = buffer.slice(end + 1);
          }
          arrived.wake.resolve();
          arrived.wake = Promise.withResolvers<void>();
        },
      },
    });
  };
  const reply = async (wanted: number | string) => {
    for (;;) {
      const found = lines.find((line) => line.id === wanted);
      if (found) return found;
      await arrived.wake.promise;
    }
  };
  try {
    const entry = bridge.server();
    expect(entry).toMatchObject({ name: "kraka", env: [{ name: acpToolRelayVariable }] });
    const token = (entry.env[0]?.value ?? "").split(":")[1];
    // A connection without the session's token is closed and never answered.
    const stranger = await connect();
    const strangerClosed = Promise.withResolvers<void>();
    stranger.write(
      "guess\n" + JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }) + "\n",
    );
    const relay = await connect();
    relay.write(token + "\n");
    relay.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n");
    expect((await reply(1)).result).toEqual({ tools: [] });
    const configuration = {
      environmentId,
      instanceId: "host",
      endpoint: `ws://127.0.0.1:${listener.port}/tools`,
      attemptId,
      signer: { kind: "executor", principalId: "principal", keyId: "key" },
      privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    expect(bridge.provide([{ name: "inspectCheckout", configuration: {} }])).toBe(false);
    expect(bridge.provide([{ name: "inspectCheckout", configuration }])).toBe(true);
    relay.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
    expect(
      v.parse(v.object({ tools: v.array(v.object({ name: v.string() })) }), (await reply(2)).result)
        .tools,
    ).toEqual([expect.objectContaining({ name: "inspectCheckout" })]);
    relay.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "inspectCheckout",
          arguments: { commandId: "command-1", payload: { threadId: "t" } },
        },
      }) + "\n",
    );
    expect((await reply(3)).result).toMatchObject({
      isError: true,
      structuredContent: { kind: "rejected", commandId: "command-1" },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      verified: true,
      body: {
        method: "thread.inspectCheckout",
        payload: { threadId: "t" },
        sequence: 1,
        challenge: "nonce",
      },
    });
    expect(lines.some((line) => line.id === 9)).toBe(false);
    stranger.end();
    strangerClosed.resolve();
    await strangerClosed.promise;
    relay.end();
  } finally {
    bridge.close();
    await listener.stop(true);
  }
}, 30000);
