// Live cases 1; required groups ["1."]
import { expect, test } from "bun:test";
import { join } from "node:path";
import * as v from "valibot";
import { DelegatedChildRecordSchema } from "@kraka/protocol";
import { readRound, readThread } from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import { id, toolScenario } from "../fixtures/executor/executor-tools-scenario";
import { sealObservationMs } from "../fixtures/common/observation";

const writer = join(import.meta.dir, "../fixtures/worktree/worktree-move-writer.ts");

test(
  "1. Moving a parent's checkout leaves its delegated child running (S-THREAD-038)",
  () =>
    toolScenario(
      async (f) => {
        const parent = await f.start("parent");
        const [receipt] = accepted(
          await f.callTool(parent.attemptId, "launchChildren", {
            threadId: parent.threadId,
            mode: "delegate",
            items: [
              {
                childCommandId: id(),
                projectId: f.project.id,
                instruction: "child",
                checkout: "shared",
              },
            ],
          }),
          "childrenAccepted",
        ).items;
        if (receipt?.kind !== "accepted") throw Error("Expected an accepted child");
        const child = f.read((db) => readRound(db, receipt.roundId));
        if (!child) throw Error("Missing child round");
        await f.until("start", { attempt: child.attempt.attemptId });
        const stopsOf = (threadId: string) =>
          f.read(
            (db) =>
              db
                .query<{ n: number }, [string]>(
                  "SELECT count(*) AS n FROM round_stops WHERE thread=?",
                )
                .get(threadId)?.n,
          );
        expect([stopsOf(parent.threadId), stopsOf(child.threadId)]).toEqual([0, 0]);

        // The parent's executor moves the thread's checkout to a worktree of its own.
        const directory = f.read((db) => readThread(db, parent.threadId))?.directory;
        if (!directory) throw Error("Missing parent directory");
        const operationId = id(),
          since = f.log.items.length;
        accepted(
          await f.callTool(
            parent.attemptId,
            "moveCheckout",
            {
              threadId: parent.threadId,
              source: { directoryId: directory.directoryId, generation: directory.generation },
              worktreeId: crypto.randomUUID(),
              branch: null,
            },
            operationId,
          ),
          "workspaceMove",
        );
        // The daemon reports this point after the run that settled the operation has ended,
        // so every stop the move caused has been recorded by now.
        await f.until("move", { commandId: operationId, point: "settled" } as never, since);
        const owner = await f.device("owner", parent.threadId);
        expect(
          accepted(
            await owner.client.rpc("thread.readCheckoutMove", {
              threadId: parent.threadId,
              operationId,
            }),
            "workspaceMove",
          ).move.status.kind,
        ).toBe("moved");

        // The move ended the attempt that asked for it. Nobody stopped the parent, so the child
        // it delegated to is not stopped with it.
        expect([stopsOf(parent.threadId), stopsOf(child.threadId)]).toEqual([1, 0]);
        expect(f.read((db) => readRound(db, child.id))?.attempt.phase.kind).toBe("working");

        // The child runs to its own end and its result is kept.
        await f.control("finish", { attempt: child.attempt.attemptId, text: "the child's result" });
        const observer = await f.device("owner", child.threadId);
        await observer.until(
          () =>
            Object.values(observer.cache.read().rows).some(
              (r) =>
                r.row?.objectType === "round" &&
                r.row.value.id === child.id &&
                r.row.value.attempt.phase.kind === "finished",
            ),
          "the child's round finished",
          sealObservationMs,
        );
        const saved = f.read((db) =>
          db
            .query<{ data: string }, [string]>("SELECT data FROM delegated_children WHERE task=?")
            .get(receipt.taskId),
        );
        expect(
          v.parse(DelegatedChildRecordSchema, JSON.parse(saved?.data ?? "null")).state,
        ).toEqual({ kind: "completed", result: "the child's result" });
        expect(stopsOf(child.threadId)).toBe(0);
      },
      "",
      writer,
    ),
  120000,
);
