import type { GitStatusUpdate } from "@kraka/client-runtime";
import { connectPage, type FixtureCredentials } from "../browser/page-client";

function connect(input: FixtureCredentials) {
  return connectPage(input, (update) => {
    state.statuses.push(update);
    for (const notify of listeners) notify();
  });
}
const listeners = new Set<() => void>();
const state = { statuses: [] as GitStatusUpdate[], failures: [] as string[] };
function branch(subscriptionId: string, name: string) {
  return new Promise<GitStatusUpdate>((resolve) => {
    function check() {
      const last = state.statuses.filter((u) => u.subscriptionId === subscriptionId).at(-1),
        snapshot = last?.snapshot;
      if (
        last &&
        snapshot &&
        "head" in snapshot &&
        snapshot.head.kind === "branch" &&
        snapshot.head.name === name
      ) {
        listeners.delete(check);
        resolve(last);
      }
    }
    listeners.add(check);
    check();
  });
}
Object.assign(globalThis, { s15: state, S15Client: { connect, branch } });
