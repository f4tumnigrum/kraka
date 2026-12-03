import * as v from "valibot";
import {
  MessageSchema,
  type Message,
  type Round,
  type ExecutorInstanceId,
  type NativeItemId,
} from "@kraka/protocol";
import type { EnvironmentStore } from "../store/store";
export function turnContent(
  store: Pick<EnvironmentStore, "db" | "sync">,
  round: Pick<Round, "id" | "threadId">,
  instanceId: ExecutorInstanceId,
  now: () => number = Date.now,
) {
  const items = new Map<NativeItemId, Message>();
  let floor = Number.NEGATIVE_INFINITY;
  const append = (item: NativeItemId, text: string, final: string | null) => {
    const previous = items.get(item);
    const message = v.parse(MessageSchema, {
      id: previous?.id ?? crypto.randomUUID(),
      threadId: round.threadId,
      roundId: round.id,
      author: { kind: "executor", id: instanceId },
      text: final ?? (previous?.text ?? "") + text,
      references: [],
      attachments: [],
      createdAt: previous ? previous.createdAt : Math.max(now(), floor + 1),
      nativeItemId: item,
      version: String(BigInt(previous?.version ?? 0) + 1n),
    });
    store.db.transaction(() => {
      store.db.run("INSERT OR REPLACE INTO messages VALUES(?,?)", [
        message.id,
        JSON.stringify(message),
      ]);
      store.sync.record([{ objectType: "message", value: message }]);
    })();
    items.set(item, message);
    store.sync.notify();
  };
  return Object.assign(append, {
    text: () => Array.from(items.values(), (message) => message.text).join("\n"),
    after: (at: number) => {
      floor = Math.max(floor, at);
    },
  });
}
