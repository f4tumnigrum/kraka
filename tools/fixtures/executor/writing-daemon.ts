import * as v from "valibot";
import {
  readRound,
  readThread,
  readWritingDraft,
  registerProject,
  savedBinding,
  type EnvironmentStore,
  frozenDelivery,
} from "@kraka/environment";
import {
  AttemptIdSchema,
  CommandIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  WritingTargetSchema,
  WritingTaskSchema,
} from "@kraka/protocol";
import { startWriter } from "@kraka/daemon/testing";
import { nativeEvent } from "@kraka/adapter-replay/testing";
import { writingFamily } from "./writing-family";

// A real writer with one change: its executor family is the fixture that serves text from the local peer.
const [state, project, owner] = process.argv.slice(2);
if (!state || !project || !owner || !process.send) throw Error("Expected private fixture IPC");
const publish = process.send.bind(process);
let store: EnvironmentStore | undefined;
let projectId: string | undefined;
const writer = await startWriter(state, null, {
  options: { families: [await writingFamily(publish)] },
  probe: {
    opened(opened) {
      store = opened;
      const environmentId = opened.writer.environmentId;
      const registered = registerProject({
        environmentId,
        transaction: opened,
        realPath: project,
        commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
        actor: { environmentId, id: v.parse(PrincipalIdSchema, owner), allows: () => true },
      });
      if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
        throw Error("Project registration failed");
      projectId = registered.result.project.id;
    },
  },
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
const control = v.variant("action", [
  v.object({ action: v.literal("conversation"), threadId: ThreadIdSchema }),
  v.object({
    action: v.literal("draft"),
    target: WritingTargetSchema,
    task: WritingTaskSchema,
  }),
  v.object({ action: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
  v.object({ action: v.literal("close") }),
]);
/** Everything a writing request must leave alone: the thread's session, its attempts and frozen inputs. */
function conversation(db: EnvironmentStore, threadId: v.InferOutput<typeof ThreadIdSchema>) {
  const rounds = db.db
    .query<{ id: string }, [string]>(
      "SELECT id FROM rounds WHERE json_extract(data,'$.threadId')=? ORDER BY rowid",
    )
    .all(threadId)
    .map(({ id }) => readRound(db.db, id));
  return {
    thread: readThread(db.db, threadId),
    binding: savedBinding(db, threadId),
    bindings: db.db
      .query<{ data: string }, [string]>(
        "SELECT data FROM codex_bindings WHERE thread=? ORDER BY epoch",
      )
      .all(threadId)
      .map((row) => JSON.parse(row.data)),
    attempts: rounds.map((round) => round && { roundId: round.id, ...round.attempt }),
    deliveries: rounds.map((round) => round && frozenDelivery(db, round.attempt.deliveryId)),
  };
}
process.on("message", async (raw) => {
  const { id } = v.parse(v.object({ id: v.string() }), raw);
  try {
    const message = v.parse(control, raw);
    if (!store) throw Error("Writer store unavailable");
    let result: unknown = true;
    if (message.action === "conversation") result = conversation(store, message.threadId);
    else if (message.action === "draft")
      result = readWritingDraft(store, message.target, message.task);
    else if (message.action === "finish") nativeEvent(message.attempt, "finish", message.text);
    else await writer.close();
    publish({ event: "ack", id, result });
    if (message.action === "close") process.disconnect?.();
  } catch (error) {
    publish({ event: "error", id, reason: error instanceof Error ? error.message : "failure" });
  }
});
publish({ event: "ready", publication: writer.instance, projectId });
