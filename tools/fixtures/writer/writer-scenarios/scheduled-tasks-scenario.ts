import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";
import type { ScheduleClock } from "@kraka/environment";
import { taskPeerFamily } from "../../executor/scheduled-task-family";
import type { Scenario } from "./writer-scenario";

const settings = v.object({ wall: v.number(), zone: v.string(), holdDispatch: v.boolean() });
const command = v.object({
  id: v.string(),
  command: v.variant("kind", [
    v.object({ kind: v.literal("advanceTo"), utcMs: v.number() }),
    v.object({
      kind: v.literal("arm"),
      boundary: v.picklist(["beforeCommit", "afterCommit"]),
      taskId: v.string(),
      dueAt: v.number(),
    }),
    v.object({ kind: v.literal("snapshot"), taskId: v.string() }),
    v.object({ kind: v.literal("releaseDispatch") }),
  ]),
});
export const boundaryFile = (state: string, boundary: string) =>
  join(dirname(state), `schedule-${boundary}.json`);
export const clockFile = (state: string) => join(dirname(state), "schedule-clock.json");
/**
 * The real writer with an injected clock and two stop points. The test moves the wall and the
 * monotonic clock together over the private channel and hears when each pass has finished.
 */
export const scheduledTasks: Scenario = ({ state }) => {
  const start = v.parse(settings, JSON.parse(readFileSync(clockFile(state), "utf8")));
  // A case can keep every accepted input unclaimed, so a restart finds it exactly as it was filed.
  const dispatch = Promise.withResolvers<void>();
  if (!start.holdDispatch) dispatch.resolve();
  return {
    setup: {
      options: { families: [taskPeerFamily] },
      probe: {
        beforeDispatch: () => dispatch.promise,
        opened(store) {
          const tasks = store.services.scheduledTasks;
          const bootId = store.writer.instanceId;
          let wall = start.wall,
            monotonic = 0,
            ticked = 0,
            tick: (() => void) | null = null;
          const clock: ScheduleClock = {
            wall: () => wall,
            monotonic: () => monotonic,
            zone: () => start.zone,
            every(_ms, run) {
              tick = run;
              return () => {
                tick = null;
              };
            },
          };
          tasks.clock = clock;
          let armed: { boundary: string; taskId: string; dueAt: number } | null = null;
          /** Reports the exact boundary in a file written before the writer stops for good. */
          function stopAt(boundary: string, slot: { taskId: string; dueAt: number }, data: object) {
            if (armed?.boundary !== boundary || armed.taskId !== slot.taskId) return;
            if (armed.dueAt !== slot.dueAt) return;
            const marker = boundaryFile(state, boundary);
            if (existsSync(marker)) return;
            writeFileSync(marker + ".tmp", JSON.stringify({ bootId, boundary, ...data }));
            renameSync(marker + ".tmp", marker);
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
          }
          tasks.hooks = {
            beforeCommit: (slot) => stopAt("beforeCommit", slot, { slot }),
            afterCommit: (slot, trigger) => stopAt("afterCommit", slot, { slot, trigger }),
            scanned(report) {
              process.send?.({
                event: "scanFinished",
                bootId,
                utcMs: report.at,
                results: report.results,
              });
            },
          };
          process.on("message", (raw: unknown) => {
            const parsed = v.safeParse(command, raw);
            if (!parsed.success) return;
            const { id, command: request } = parsed.output;
            try {
              if (request.kind === "advanceTo") {
                const delta = request.utcMs - wall;
                wall = request.utcMs;
                monotonic += Math.max(delta, 0);
                process.send?.({ reply: id });
                // One tick stands for every 5,000 ms boundary this move crossed.
                if (monotonic - ticked >= 5_000) {
                  ticked = monotonic;
                  tick?.();
                }
                return;
              }
              if (request.kind === "arm") {
                armed = request;
                process.send?.({ reply: id });
                return;
              }
              if (request.kind === "releaseDispatch") {
                dispatch.resolve();
                process.send?.({ reply: id });
                return;
              }
              const rows = store.db
                .query<{ key: string; round: string | null }, [string]>(
                  "SELECT key,round FROM scheduled_triggers WHERE task=? ORDER BY rowid",
                )
                .all(request.taskId);
              const roundIds = rows.flatMap((row) => (row.round ? [row.round] : []));
              const deliveries = roundIds.flatMap((round) =>
                store.db
                  .query<{ id: string }, [string]>("SELECT id FROM deliveries WHERE round=?")
                  .all(round)
                  .map((row) => row.id),
              );
              process.send?.({
                reply: id,
                snapshot: {
                  position: tasks.position(),
                  triggerKeys: rows.map((row) => row.key),
                  queueEntries: roundIds.length,
                  roundIds,
                  deliveryIds: deliveries,
                },
              });
            } catch (error) {
              process.send?.({ reply: id, error: String(error) });
            }
          });
        },
      },
    },
  };
};
