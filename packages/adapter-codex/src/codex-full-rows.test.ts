import { afterAll, beforeAll, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentIdSchema,
  CAPABILITY_IDS,
  EXECUTOR_TOOL_METHODS,
  MessageIdSchema,
  ObjectVersionSchema,
  canonicalJson,
} from "@kraka/protocol";
import type { AdapterAttachment, AdapterEventPayload } from "@kraka/environment";
import {
  codexAdapterSite,
  delivery,
  fullActions,
} from "../../../tools/fixtures/codex-adapter-site";
import { removeFixtureState } from "../../../tools/fixtures/replay-process";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-codex-rows-"));
}, 60000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);
type Site = Awaited<ReturnType<typeof codexAdapterSite>>;
const sha = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
/** A claimed attachment as the environment freezes it: its place on disk and its original digest. */
async function attach(s: Site, kind: "image" | "file" | "text", name: string, bytes: Uint8Array) {
  const path = join(s.cwd, name);
  await writeFile(path, bytes);
  const carrier: AdapterAttachment = {
    reference: {
      kind,
      id: v.parse(AttachmentIdSchema, crypto.randomUUID()),
      version: v.parse(ObjectVersionSchema, "1"),
    },
    path,
    mediaType: kind === "image" ? "image/png" : kind === "text" ? "text/plain" : "application/pdf",
    byteLength: bytes.length,
    digest: sha(bytes),
  };
  return carrier;
}
const of = <K extends AdapterEventPayload["kind"]>(events: AdapterEventPayload[], kind: K) =>
  events.filter((e): e is Extract<AdapterEventPayload, { kind: K }> => e.kind === kind);
const text = (value: string) => ({ type: "text", text: value, text_elements: [] });

test("All 46 rows are answered, and a narrowed peer keeps the basic turn", async () => {
  const full = await codexAdapterSite(dir, fullActions, { home: true });
  const narrow = await codexAdapterSite(dir, { requests: [], notices: [] });
  try {
    const matrix = full.probe.declaration.matrix;
    expect(Object.keys(matrix)).toEqual([...CAPABILITY_IDS]);
    const kinds = (kind: string) =>
      CAPABILITY_IDS.filter((id) => matrix[id].kind === kind).map(String);
    expect(kinds("substitute")).toEqual(["submitFileInput", "answerAfterDisconnect"]);
    // What stays unavailable: one row the design itself marks so, two this product cannot bind,
    // and three that need a ChatGPT account or a login flow the synthetic account does not have.
    expect(kinds("unsupported")).toEqual([
      "queueNextInput",
      "changePermissionDuringRun",
      "startLogin",
      "reportQuota",
      "reportCost",
      "declareTerms",
    ]);
    expect(kinds("native")).toHaveLength(38);
    for (const id of CAPABILITY_IDS) {
      const row = matrix[id];
      if (row.kind !== "native") expect(row.reason.length).toBeGreaterThan(20);
    }
    expect(matrix.declareTerms).toEqual({
      kind: "unsupported",
      reason: "The capability snapshot has no field that carries account terms",
    });
    expect(full.probe.declaration.steering.insertCurrent).toEqual({
      support: { kind: "native" },
      readReceipt: "no",
      accepts: ["text", "image", "file"],
    });
    expect(full.probe.declaration.childWork).toBe("nativeTask");

    // The same package against a peer that lists none of the optional features.
    const less = narrow.probe.declaration.matrix;
    for (const id of [
      "submitImageInput",
      "exposeReasoning",
      "reportFileChanges",
      "updatePlan",
      "steerCurrentWithAttachments",
      "forkAtRound",
      "compactContext",
      "reportChildWork",
      "isolateAccounts",
      "provideTools",
    ] as const)
      expect(less[id]).toMatchObject({ kind: "unsupported" });
    expect(less.provideTools).toMatchObject({ reason: expect.stringContaining("item/tool/call") });
    expect(narrow.probe.declaration.childWork).toBe("unsupported");
    const q = await narrow.open();
    const sent = await q.turn("command");
    expect(sent.reply).toMatchObject({ kind: "ok", value: { kind: "written" } });
    // No experimental field was sent to a peer that did not offer the feature.
    expect(narrow.notes.items.find((n) => n.event === "opened")).toMatchObject({
      dynamicTools: null,
    });
    expect(
      narrow.ledger
        .rows()
        .filter((r) => r.event === "capabilities")
        .every((r) => r.experimental === false),
    ).toBe(true);
    narrow.act("finish");
    await q.events.until((e) => e.kind === "roundEnded", 0, 10000);
    expect(of(q.events.items, "contentDelta").at(-1)).toMatchObject({
      role: "assistant",
      finalText: "The marker was coral.",
    });
  } finally {
    await full.close();
    await narrow.close();
  }
}, 90000);

test("An image travels by its frozen path, a file as text, and changed bytes are not sent", async () => {
  const s = await codexAdapterSite(dir, fullActions);
  try {
    const image = await attach(s, "image", "jar.png", new Uint8Array([137, 80, 78, 71, 1, 2, 3]));
    const note = await attach(s, "text", "note.txt", new TextEncoder().encode("Use coral.\n"));
    const pdf = await attach(s, "file", "label.pdf", new Uint8Array([37, 80, 68, 70, 9]));
    const q = await s.open();
    const sent = await q.turn("command", [image, note, pdf]);
    expect(sent.reply).toMatchObject({ kind: "ok", value: { kind: "written" } });
    expect(sent.note).toMatchObject({
      input: [
        text("command"),
        { type: "localImage", path: image.path },
        text("Use coral.\n"),
        text(`Attached file ${pdf.path} (application/pdf, 5 bytes)`),
      ],
    });
    // A message added to the running turn carries the same kinds.
    const steer = (carriers: AdapterAttachment[]) =>
      q.invoke({
        kind: "steer",
        capability: carriers.length ? "steerCurrentWithAttachments" : "steerCurrentRound",
        deliveryId: delivery(),
        attemptId: q.attemptId,
        mode: "insertCurrent",
        input: {
          id: v.parse(MessageIdSchema, crypto.randomUUID()),
          text: "add detail",
          references: [],
          attachments: carriers.map((c) => c.reference),
        },
        ...(carriers.length && { carriers }),
      });
    expect(await steer([image])).toMatchObject({ kind: "ok", value: { kind: "written" } });
    expect(await s.note("steered")).toMatchObject({
      root: sent.note?.root,
      input: [text("add detail"), { type: "localImage", path: image.path }],
    });
    // The file changed after its upload. Nothing is written for it, in a steer or in a new turn.
    await writeFile(image.path, new Uint8Array([137, 80, 78, 71, 9, 9, 9]));
    expect(await steer([image])).toMatchObject({ kind: "rejected", reason: "unsupported" });
    expect(s.ledger.rows().filter((r) => r.event === "turn/steer")).toHaveLength(1);
    s.act("finish");
    await q.events.until((e) => e.kind === "roundEnded", 0, 10000);
    await q.close();
    const again = await s.open(q.session.nativeSessionId);
    expect((await again.turn("command", [image])).reply).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
    });
    // A carrier the environment did not supply is not replaced by a guess.
    expect(
      await again.invoke({
        kind: "deliverInput",
        capability: "submitFileInput",
        deliveryId: delivery(),
        attemptId: again.attemptId,
        input: {
          id: v.parse(MessageIdSchema, crypto.randomUUID()),
          text: "command",
          references: [],
          attachments: [pdf.reference],
        },
      }),
    ).toMatchObject({ kind: "rejected", reason: "unsupported" });
    expect(s.ledger.rows().filter((r) => r.event === "turn/start")).toHaveLength(1);
  } finally {
    await s.close();
  }
}, 90000);

test("Reasoning, the plan, file changes and child work are reported on their own turn", async () => {
  const s = await codexAdapterSite(dir, fullActions);
  try {
    const q = await s.open();
    const sent = await q.turn("command");
    const root = sent.note?.root;
    s.act("reasoning");
    await s.note("reasoning");
    s.act("plan");
    await s.note("plan");
    s.act("file-change");
    await s.note("file-change");
    s.act("child:thread-child:completed");
    await s.note("child");
    s.act("finish");
    await q.events.until((e) => e.kind === "roundEnded", 0, 10000);
    const events = q.events.items;

    // The published summary is shown part by part. Raw text stops once a summary exists.
    const reasoning = of(events, "contentDelta").filter((e) => e.role === "reasoning");
    expect(reasoning.map((e) => [e.itemId, e.text, e.finalText])).toEqual([
      ["sample-reasoning", "raw ", null],
      ["sample-reasoning", "Checked the jar.", null],
      ["sample-reasoning", "\n\n", null],
      ["sample-reasoning", "Chose coral.", null],
      ["sample-reasoning", "", "Checked the jar.\n\nChose coral."],
    ]);

    // Steps are numbered from 1 by position and the whole list is replaced. A repeat is not a change.
    expect(of(events, "planChanged").map((e) => e.items)).toEqual([
      [
        { id: "1", text: "Read the label", state: "complete" },
        { id: "2", text: "Pick a color", state: "active" },
        { id: "3", text: "Write it down", state: "pending" },
      ],
      [
        { id: "1", text: "Read the label", state: "complete" },
        { id: "2", text: "Pick a color", state: "complete" },
        { id: "3", text: "Write it down", state: "pending" },
      ],
    ]);

    expect(
      of(events, "fileChanged").map((e) => [e.path, e.change, e.destination, e.patch]),
    ).toEqual([
      ["notes/new.txt", "created", null, "+coral\n"],
      ["notes/old.txt", "moved", "notes/moved.txt", "-teal\n+coral\n"],
      ["notes/gone.txt", "deleted", null, "-teal\n"],
    ]);

    // The child is registered by its own thread's root, once per state, under this root.
    const child = {
      kind: "childChanged",
      attemptId: q.attemptId,
      childId: "turn-of-thread-child",
      parentId: root,
      origin: "nativeTask",
      run: "thread-child",
    };
    expect<unknown[]>(of(events, "childChanged")).toEqual(
      ["started", "active", "completed"].map((state) => ({ ...child, state })),
    );
    const calls = of(events, "toolActivity").filter((e) => e.callId.startsWith("sample-spawn"));
    expect(calls.map((e) => [e.phase, e.input, e.output])).toEqual([
      ["started", { tool: "spawnAgent", threads: ["thread-child"] }, null],
      ["ended", null, { status: "completed" }],
    ]);
    // The child's end closed nothing but the child.
    expect(of(events, "roundEnded")).toMatchObject([
      { nativeRootTurnId: root, outcome: { reason: "completed" } },
    ]);
  } finally {
    await s.close();
  }
}, 90000);

test("A dynamic tool call is answered with the environment's own signed receipt", async () => {
  const s = await codexAdapterSite(dir, fullActions);
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const hello = {
    environmentId: "environment-one",
    instanceId: "writer-one",
    connectionId: crypto.randomUUID(),
    challengeId: crypto.randomUUID(),
    challenge: "fake-challenge-0123456789abcdef0123456789abcdef",
  };
  const requests: Record<string, unknown>[] = [];
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      if (server.upgrade(req, { data: null })) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      data: null as null,
      open(ws) {
        ws.send(JSON.stringify(hello));
      },
      message(ws, raw) {
        const request = v.parse(v.record(v.string(), v.unknown()), JSON.parse(String(raw)));
        const { signature, ...body } = request;
        const valid = verify(
          "sha256",
          Buffer.from(canonicalJson(body)),
          { key: keys.publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(String(signature), "base64url"),
        );
        requests.push({ ...body, valid });
        ws.send(
          JSON.stringify({
            kind: "rejected",
            commandId: request.commandId,
            failure: { kind: "notFound" },
          }),
        );
      },
    },
  });
  try {
    const q = await s.open();
    // The experimental API was opted into, and the new thread declared every tool by name.
    expect(await s.note("opened")).toMatchObject({
      dynamicTools: Object.keys(EXECUTOR_TOOL_METHODS),
    });
    expect(
      s.ledger.rows().filter((r) => r.event === "capabilities" && r.experimental),
    ).toHaveLength(1);
    const sent = await q.turn("command");
    const call = async (body: object) => {
      const since = s.notes.items.length;
      s.act("tool-call:" + JSON.stringify(body));
      return (await s.note("tool-replied", since)).result;
    };
    const commandId = crypto.randomUUID(),
      payload = { threadId: "thread-one", attemptId: q.attemptId };
    const args = { commandId, payload };
    // Before the environment installs its grant, a call is refused and nothing is sent.
    expect(await call({ tool: "inspectCheckout", arguments: args })).toEqual({
      contentItems: [{ type: "inputText", text: "No tools are installed for this attempt" }],
      success: false,
    });
    const configuration = {
      environmentId: hello.environmentId,
      instanceId: hello.instanceId,
      attemptId: q.attemptId,
      endpoint: "ws://127.0.0.1:" + listener.port + "/tools",
      signer: { kind: "executor", principalId: "executor-one", keyId: "key-one" },
      privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    expect(
      await q.invoke({
        kind: "service",
        capability: "provideTools",
        deliveryId: delivery(),
        request: {
          kind: "provideTools",
          tools: [
            { name: "inspectCheckout", configuration },
            { name: "sendInput", configuration },
          ],
        },
      }),
    ).toEqual({
      kind: "ok",
      value: { kind: "service", result: { installed: ["inspectCheckout", "sendInput"] } },
    });
    const receipt = { kind: "rejected", commandId, failure: { kind: "notFound" } };
    expect(await call({ tool: "inspectCheckout", arguments: args })).toEqual({
      contentItems: [{ type: "inputText", text: JSON.stringify(receipt) }],
      success: false,
    });
    expect(requests).toEqual([
      {
        kind: "signedRequest",
        protocolVersion: { major: 1, minor: 0 },
        environmentId: hello.environmentId,
        connectionId: hello.connectionId,
        challengeId: hello.challengeId,
        challenge: hello.challenge,
        signer: configuration.signer,
        sequence: 1,
        commandId,
        method: EXECUTOR_TOOL_METHODS.inspectCheckout.method,
        payload,
        valid: true,
      },
    ]);
    // A tool that was not granted, a malformed call and a call for another turn reach no listener.
    expect(await call({ tool: "launchChildren", arguments: args })).toMatchObject({
      success: false,
    });
    expect(await call({ tool: "sendInput", arguments: { payload } })).toMatchObject({
      success: false,
    });
    expect(await call({ tool: "sendInput", arguments: args, turnId: "another-turn" })).toEqual({
      contentItems: [{ type: "inputText", text: "The call does not belong to this turn" }],
      success: false,
    });
    expect(requests).toHaveLength(1);
    s.act("finish");
    await q.events.until((e) => e.kind === "roundEnded", 0, 10000);
    expect(of(q.events.items, "roundEnded")).toMatchObject([{ nativeRootTurnId: sent.note?.root }]);
    // A resumed thread keeps the tools its first start declared. They are not declared again.
    await q.close();
    const since = s.notes.items.length;
    await s.open(q.session.nativeSessionId);
    expect(await s.note("resume-complete", since)).toMatchObject({ dynamicTools: null });
  } finally {
    try {
      await s.close();
    } finally {
      await listener.stop(true);
    }
  }
}, 90000);

test("The model and its options apply from the next turn, and a failure keeps its native class", async () => {
  const s = await codexAdapterSite(dir, fullActions);
  try {
    const q = await s.open();
    const other = { id: "other", options: { effort: "medium", serviceTier: "default" } };
    const change = (model: { id: string; options: Record<string, string> }) =>
      q.invoke({
        kind: "service",
        capability: "changeModel",
        deliveryId: delivery(),
        request: { kind: "changeModel", model },
      });
    const options = (values: Record<string, string>) =>
      q.invoke({
        kind: "service",
        capability: "setModelOptions",
        deliveryId: delivery(),
        request: { kind: "setModelOptions", options: values },
      });
    // What the catalog does not offer is refused before anything is recorded.
    expect(await change({ ...other, id: "absent" })).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
    });
    expect(await options({ effort: "extreme" })).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
    });
    expect(await change({ id: "other", options: {} })).toEqual({
      kind: "ok",
      value: {
        kind: "service",
        result: { model: { id: "other", options: {} }, effectiveAt: "nextTurn" },
      },
    });
    expect(await options(other.options)).toEqual({
      kind: "ok",
      value: { kind: "service", result: { options: other.options, effectiveAt: "nextTurn" } },
    });
    expect(await s.note("opened")).toMatchObject({ model: "gpt-5.4", serviceTier: null });
    const sent = await q.turn("command");
    expect(sent.note).toMatchObject({ model: "other", effort: "medium", serviceTier: "default" });
    // The turn is already written. A later selection cannot reach it.
    expect(await change(other)).toMatchObject({ kind: "rejected", reason: "invalidState" });

    s.act("fail:usageLimitExceeded");
    const limited = await q.events.until((e) => e.kind === "roundEnded", 0, 10000);
    expect(limited).toMatchObject({
      outcome: { reason: "failed", failure: { kind: "usageLimit", resetAt: 1767229200000 } },
    });
    await q.close();
    // An unchanged selection sends no model override.
    for (const [info, failure] of [
      ["unauthorized", { kind: "authentication", message: "Synthetic unauthorized" }],
      ["plain", { kind: "operationRejected", message: "Synthetic plain" }],
      ["serverOverloaded", { kind: "operationRejected", message: "Synthetic serverOverloaded" }],
    ] as const) {
      const next = await s.open(q.session.nativeSessionId);
      expect((await next.turn("command")).note).toMatchObject({ model: null, effort: "medium" });
      s.act("fail:" + info);
      expect(await next.events.until((e) => e.kind === "roundEnded", 0, 10000)).toMatchObject({
        outcome: { reason: "failed", failure },
      });
      await next.close();
    }
  } finally {
    await s.close();
  }
}, 90000);

test("Each instance runs under its own home, in its directory, with its variables", async () => {
  const first = await codexAdapterSite(dir, fullActions, { home: true });
  const second = await codexAdapterSite(dir, fullActions, { home: true });
  const shared = await codexAdapterSite(dir, fullActions);
  try {
    expect(first.home).not.toBe(second.home);
    for (const s of [first, second]) {
      expect(s.probe.declaration.matrix.isolateAccounts).toEqual({ kind: "native" });
      // Codex itself reported the home it uses, and a saved session resumes only under it.
      expect(JSON.parse(s.probe.bindingContext)).toMatchObject({
        nativeHome: s.home,
        configurationRoot: s.home,
      });
    }
    expect(shared.probe.declaration.matrix.isolateAccounts).toEqual({
      kind: "unsupported",
      reason: "This instance has no configuration directory of its own that Codex reported using",
    });
    const q = await first.open();
    expect(await first.note("opened")).toMatchObject({ cwd: first.cwd });
    const spawned = first.ledger.rows().filter((r) => r.event === "spawn");
    expect(spawned.length).toBeGreaterThan(0);
    for (const row of spawned)
      expect(row).toMatchObject({ cwd: first.cwd, variable: "site-variable" });
    await q.close();
  } finally {
    await first.close();
    await second.close();
    await shared.close();
  }
}, 90000);
