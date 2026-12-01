import * as v from "valibot";
import type { EnvironmentStore } from "@kraka/environment";
import { settingPeer } from "../setting-peer";
import type { Scenario } from "./writer-scenario";
import { worktreeLifecycle } from "./worktree-lifecycle-scenario";

const control = v.object({ op: v.literal("drop"), key: v.string() });
/** The worktree lifecycle points, a committed-field signal for every session write, and one reply the test can lose. */
export const projectSettings: Scenario = (options) => {
  const base = worktreeLifecycle(options).setup.probe ?? {};
  let store: EnvironmentStore | undefined;
  const drops = new Set<string>();
  process.on("message", (raw) => {
    const message = v.safeParse(control, raw);
    if (!message.success) return;
    drops.add(message.output.key);
    process.send?.({ event: "control", op: "drop", key: message.output.key });
  });
  return {
    setup: {
      probe: {
        ...base,
        opened(opened) {
          base.opened?.(opened);
          store = opened;
        },
        settingReply: settingPeer(options.state, () => {
          if (!store) throw Error("Writer not open");
          return store;
        }), // The command is committed. Its reply never reaches the local command socket.
        committed(request, receipt) {
          if (!drops.delete(request.commandId)) return base.committed?.(request, receipt);
          process.send?.({ event: "dropped", commandId: request.commandId, kind: receipt.kind });
          return "disconnect";
        },
      },
    },
  };
};
