import type { ThreadId } from "@kraka/protocol";
import type { EnvironmentStore } from "../store/store";

export function consumeFreshContext(store: EnvironmentStore, thread: ThreadId) {
  return !!store.db.run("DELETE FROM session_fresh_context WHERE thread=?", [thread]).changes;
}
