import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { readManaged, readRound, readThread, type EnvironmentStore } from "@kraka/environment";
import { faults } from "./faults-scenario";
import type { Scenario } from "./writer-scenario";

/**
 * The replay peer records the directory of every delivery. This scenario also reports, in order,
 * each project-creation witness, each preparation point, and the claim a delivery was made under.
 */
export const projects: Scenario = (options) => {
  const { state, adapter } = options;
  const base = faults({ ...options, point: "peer" }).setup.probe ?? {};
  const peer = adapter.invoke;
  let store: EnvironmentStore | undefined;
  adapter.invoke = (async (...args: Parameters<typeof peer>) => {
    const command = args[2];
    if (command.kind === "deliverInput" && store) {
      const row = store.db
        .query<{ round: string }, [string]>("SELECT round FROM deliveries WHERE id=?")
        .get(command.deliveryId);
      const round = row && readRound(store.db, row.round);
      const thread = round && readThread(store.db, round.threadId);
      const managed = thread?.worktreeId ? readManaged(store.db, thread.worktreeId) : null;
      process.send?.({
        event: "delivering",
        deliveryId: command.deliveryId,
        threadId: thread?.id ?? null,
        claim: managed
          ? { phase: managed.claim.phase.kind, generation: managed.claim.generation }
          : null,
      });
    }
    return peer(...args);
  }) as typeof peer;
  return {
    setup: {
      probe: {
        ...base,
        opened(opened) {
          base.opened?.(opened);
          store = opened;
          const service = opened.services.projects;
          const relay = join(state, "clone-options.json");
          if (existsSync(relay))
            service.cloneOptions = v.parse(
              v.array(v.string()),
              JSON.parse(readFileSync(relay, "utf8")),
            );
          service.hook = (point, creation) =>
            process.send?.({ event: "projectCreation", point, creation });
        },
        preparation(point, managed) {
          process.send?.({
            event: "preparation",
            point,
            worktreeId: managed.claim.worktreeId,
            phase: managed.claim.phase.kind,
            generation: managed.claim.generation,
          });
        },
        update(event) {
          base.update?.(event);
          if (event.kind === "round.ended")
            process.send?.({ event: "roundEnded", roundId: event.roundId });
        },
        browserFixture(path: string) {
          if (path === "/s53")
            return new Response('<!doctype html><script src="/s53-client.js"></script>', {
              headers: { "Content-Type": "text/html" },
            });
          if (path === "/s53-client.js")
            return new Response(Bun.file(join(state, "s53-client.js")), {
              headers: { "Content-Type": "application/javascript" },
            });
          return null;
        },
      },
    },
  };
};
