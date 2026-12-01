import * as v from "valibot";
import { HistoryPageSchema } from "@kraka/protocol";
import { startWriter } from "@kraka/daemon/testing";
import {
  worktreeWorkerCommand,
  runWorktreeWorker,
  type EnvironmentStore,
} from "@kraka/environment";
import { toolFamily } from "@kraka/adapter-replay/testing";
import { persist } from "./thread-seed";
import { searchControl, serveSearchControls } from "../common/thread-search-controls";

if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const [dir] = process.argv.slice(2);
if (!dir || !process.send) throw Error("Expected private writer");
const publish = process.send.bind(process);
let store: EnvironmentStore | undefined;
let search: ReturnType<typeof serveSearchControls> | undefined;
const family = await toolFamily(publish);
const writer = await startWriter(dir, null, {
  options: { families: [family] },
  probe: {
    opened(opened) {
      store = opened;
      search = serveSearchControls(opened);
    },
  },
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
const control = v.variant("action", [
  v.object({ action: v.literal("close") }),
  v.object({ action: v.literal("search"), command: searchControl }),
  v.object({ action: v.literal("rows"), rows: v.array(HistoryPageSchema.entries.rows.item) }),
]);
process.on("message", async (raw) => {
  const { id } = v.parse(v.object({ id: v.string() }), raw);
  try {
    const msg = v.parse(control, raw);
    let result: unknown = true;
    switch (msg.action) {
      case "search":
        result = search?.(msg.command);
        break;
      case "rows":
        if (!store) throw Error("Store is not open");
        persist(store, msg.rows);
        break;
      case "close":
        await writer.close();
        break;
    }
    publish({ event: "ack", id, result });
    if (msg.action === "close") process.disconnect?.();
  } catch (e) {
    publish({ event: "error", id, reason: e instanceof Error ? e.message : "fixture failure" });
  }
});
process.on("disconnect", () => process.exit(0));
