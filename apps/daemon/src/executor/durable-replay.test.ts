import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import {
  acceptFirstInput,
  openStore,
  openWriter,
  readRound,
  registerProject,
} from "@kraka/environment";
import {
  CommandIdSchema,
  HostInstanceIdSchema,
  MessageSchema,
  PrincipalIdSchema,
  type ReplayTurnUpdate,
} from "@kraka/protocol";
import { openWriterServices } from "../writer-features/lifecycle";
import { dispatchReplay } from "./durable-replay";

test("a basic-turn replay round stores the executor's answer next to the person's message", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-durable-replay-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const services = openWriterServices(store);
  try {
    const recording = parseReplayRecording(
      readFileSync(
        join(import.meta.dir, "../../../../fixtures/executors/codex/basic-turn.jsonl"),
        "utf8",
      ),
    );
    const root = join(dir, "project");
    mkdirSync(root);
    const actor = {
      id: v.parse(PrincipalIdSchema, "owner"),
      environmentId: store.writer.environmentId,
      allows: () => true,
    };
    const project = registerProject({
      transaction: store,
      environmentId: store.writer.environmentId,
      actor,
      realPath: root,
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    });
    if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
      throw Error("Missing project");
    const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
    const started = acceptFirstInput({
      transaction: store,
      verifiedActor: actor,
      commandId,
      threadStart: {
        projectId: project.result.project.id,
        worktreeId: null,
        content: { text: recording.expectedText, references: [], attachments: [] },
      },
    });
    if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
      throw Error("Missing thread");
    const round = readRound(store.db, started.result.roundId);
    if (!round) throw Error("Missing round");
    const updates: ReplayTurnUpdate[] = [];
    await dispatchReplay(
      store,
      round,
      commandId,
      {
        adapter: createReplayAdapter(recording),
        expectedText: recording.expectedText,
        modelId: recording.modelId,
      },
      (update) => updates.push(update),
      new AbortController().signal,
      new Map(),
    );
    const final = updates.find((update) => update.kind === "assistant.final");
    expect(updates.at(-1)?.kind).toBe("round.ended");
    expect(final?.kind).toBe("assistant.final");
    const messages = store.db
      .query<{ data: string }, []>("SELECT data FROM messages")
      .all()
      .map((row) => v.parse(MessageSchema, JSON.parse(row.data)));
    expect(
      messages.map((message) => ({ author: message.author.kind, text: message.text })),
    ).toEqual([
      { author: "person", text: recording.expectedText },
      { author: "executor", text: final?.kind === "assistant.final" ? final.text : "" },
    ]);
    expect(messages[1]?.roundId).toBe(round.id);
  } finally {
    await services.close();
    store.db.close(true);
    lock.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
