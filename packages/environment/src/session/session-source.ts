import * as v from "valibot";
import {
  AdapterFamilySchema,
  ChildModelSchema,
  ExecutorInstanceIdSchema,
  NativeSessionIdSchema,
  type ThreadId,
} from "@kraka/protocol";
import { type FirstSendStore } from "../store/first-send-store";
const verifiedSource = v.strictObject({
  family: AdapterFamilySchema,
  instanceId: ExecutorInstanceIdSchema,
  account: v.string(),
  continuationKey: v.string(),
  checkout: v.string(),
  nativeSessionId: NativeSessionIdSchema,
  model: ChildModelSchema,
});
export function saveImportedSessionSource(
  store: FirstSendStore,
  threadId: ThreadId,
  source: v.InferOutput<typeof verifiedSource>,
) {
  const data = v.parse(verifiedSource, source);
  store.db.run("INSERT OR IGNORE INTO imported_session_sources VALUES(?,?)", [
    threadId,
    JSON.stringify(data),
  ]);
  return Bun.deepEquals(readImportedSessionSource(store, threadId), data);
}
export function readImportedSessionSource(store: FirstSendStore, threadId: ThreadId) {
  const row = store.db
    .query<{ data: string }, [string]>("SELECT data FROM imported_session_sources WHERE thread=?")
    .get(threadId);
  return row ? v.parse(verifiedSource, JSON.parse(row.data)) : null;
}
