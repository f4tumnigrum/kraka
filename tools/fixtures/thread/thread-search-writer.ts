import * as v from "valibot";
import { HistoryPageSchema } from "@kraka/protocol";
import type { EnvironmentStore } from "@kraka/environment";
import { persist } from "./thread-seed";
import { searchControl, serveSearchControls } from "../common/thread-search-controls";
import type { ToolWriterScenario } from "../executor/tool-writer-scenario";

const control = v.variant("action", [
  v.object({ action: v.literal("search"), command: searchControl }),
  v.object({ action: v.literal("rows"), rows: v.array(HistoryPageSchema.entries.rows.item) }),
]);
/** A tool writer whose store the test can search and fill with history rows. */
export const threadSearchWriter: ToolWriterScenario = () => {
  let store: EnvironmentStore | undefined;
  let search: ReturnType<typeof serveSearchControls> | undefined;
  return {
    probe: {
      opened(opened) {
        store = opened;
        search = serveSearchControls(opened);
      },
    },
    perform(raw) {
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
      }
      return result;
    },
  };
};
