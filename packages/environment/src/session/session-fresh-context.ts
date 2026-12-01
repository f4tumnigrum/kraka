import type { ThreadId } from "@kraka/protocol";
import type { EnvironmentStore } from "../store/store";

/** A completed clear marks its thread; the next input filed on the thread takes the mark. */
export function consumeFreshContext(store: EnvironmentStore, thread: ThreadId) {
  return !!store.db.run("DELETE FROM session_fresh_context WHERE thread=?", [thread]).changes;
}
