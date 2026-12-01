// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test } from "bun:test";
import { WRITING_TASKS, type WritingTarget, type WritingTask } from "@kraka/protocol";
import { accepted } from "../fixtures/common/writer-fixture";
import { commandId } from "../fixtures/common/paired-project";
import {
  writingCase,
  writingCatalogs,
  writingRoutes,
  type WritingFixture,
} from "../fixtures/executor/writing-model";

// One registry for the four purpose routes. Every case selects its models from it.
async function selectRoutes(f: WritingFixture) {
  for (const instance of ["local", "hosted"] as const) await f.configure(instance);
  // One purpose is left to the environment default. The others are project overrides.
  await f.select("transcriptCleanup", writingRoutes.transcriptCleanup, "environment");
  for (const task of WRITING_TASKS)
    if (task !== "transcriptCleanup") await f.select(task, writingRoutes[task]);
}
const request = (
  task: WritingTask,
  target: WritingTarget,
  text: string,
  destinationVersion = "0",
  sourceVersion = "5",
) => ({ task, target, text, sourceVersion, destinationVersion });

test("1. Four selected task routes (J-1.4)", async () => {
  await writingCase(async (f) => {
    await selectRoutes(f);
    // The catalog a settings page offers these selections from, after a forced refresh.
    const local = await f.refresh("local"),
      hosted = await f.refresh("hosted");
    expect(local.models?.models).toEqual(writingCatalogs.local);
    expect(hosted.models?.models).toEqual(writingCatalogs.hosted);
    expect(local.models?.models.filter((m) => m.isDefault).map((m) => m.slug)).toEqual(["model-a"]);
    expect(local.models?.models.find((m) => m.id === "commit-large")).toMatchObject({
      slug: "commit-large",
      isDefault: false,
      options: { effort: { kind: "enum", values: ["low", "high"] }, stream: { kind: "boolean" } },
    });
    expect(local.models?.models.find((m) => m.id === "retired")?.unavailableReason).toBe(
      "Retired by the provider",
    );
    expect(local.models?.models.find((m) => m.id === "title-small")).not.toHaveProperty(
      "unavailableReason",
    );
    // Two purposes share the local instance and use two of its models.
    expect(writingRoutes.threadTitle.instanceId).toBe(writingRoutes.commitMessage.instanceId);
    expect(writingRoutes.threadTitle.modelId).not.toBe(writingRoutes.commitMessage.modelId);

    const started = await f.startThread();
    const thread: WritingTarget = {
      kind: "thread",
      projectId: f.projectId,
      threadId: started.threadId,
    };
    const before = await f.conversation(started.threadId);
    expect(before.binding).toMatchObject({ instanceId: "local", attemptId: started.attemptId });
    const texts = new Set<string>();
    for (const task of WRITING_TASKS) {
      const target = task === "threadTitle" || task === "commitMessage" ? thread : f.project;
      const sent = request(
        task,
        target,
        `Source for ${task}`,
        task === "threadTitle" ? before.thread.version : "0",
      );
      const expected = f.expected(sent, writingRoutes[task]);
      const result = accepted(await f.generate(sent), "writingGenerated");
      expect(result).toMatchObject({
        task,
        target,
        model: writingRoutes[task],
        sourceVersion: "5",
        outcome: { kind: "completed", text: expected.text, status: "applied" },
      });
      // The peer saw exactly one request for this purpose, on the selected instance and model.
      expect(f.calls(task)).toEqual([expected.call]);
      texts.add(expected.text);
      if (task !== "threadTitle")
        expect(await f.draft(target, task)).toMatchObject({
          text: expected.text,
          version: "1",
          sourceVersion: "5",
        });
    }
    expect(texts.size).toBe(4);
    // The title was written. The coding attempt, its session and its frozen input were not touched.
    const after = await f.conversation(started.threadId);
    expect(after.thread.title).toBe(
      f.expected(
        request("threadTitle", thread, "Source for threadTitle"),
        writingRoutes.threadTitle,
      ).text,
    );
    expect({ ...after, thread: null }).toEqual({ ...before, thread: null });
    expect(f.peer.ledger.items).toHaveLength(4);
  });
}, 120000);

test("2. Commit and PR draft text leave Git and the platform alone (J-4.4)", async () => {
  await writingCase(async (f) => {
    await selectRoutes(f);
    const started = await f.startThread();
    const thread: WritingTarget = {
      kind: "thread",
      projectId: f.projectId,
      threadId: started.threadId,
    };
    const diff = f.diff();
    expect(diff).toContain("+second");
    const before = { refs: f.refs(), conversation: await f.conversation(started.threadId) };
    expect(before.refs.status.trim()).toBe("M version.txt");
    for (const [task, target] of [
      ["commitMessage", thread],
      ["pullRequestText", f.project],
    ] as const) {
      const sent = request(task, target, diff, "0", "9");
      const expected = f.expected(sent, writingRoutes[task]);
      expect(accepted(await f.generate(sent), "writingGenerated")).toMatchObject({
        model: writingRoutes[task],
        sourceVersion: "9",
        outcome: {
          kind: "completed",
          text: expected.text,
          status: "applied",
          destinationVersion: "1",
        },
      });
      expect(f.calls(task)).toEqual([expected.call]);
      expect(await f.draft(target, task)).toMatchObject({
        text: expected.text,
        sourceVersion: "9",
      });
    }
    // The drafts are text only: no commit, no ref update, no push and no platform request.
    expect(f.refs()).toEqual(before.refs);
    expect(before.refs.platformWrites).toBe(0);
    expect(await f.conversation(started.threadId)).toEqual(before.conversation);
  });
}, 120000);

test("3. A catalogued model the account rejects (S-EXEC-009)", async () => {
  await writingCase(async (f) => {
    await selectRoutes(f);
    const started = await f.startThread();
    const thread: WritingTarget = {
      kind: "thread",
      projectId: f.projectId,
      threadId: started.threadId,
    };
    const before = await f.conversation(started.threadId);
    // M stays in the catalog. The instance refuses it when it is invoked.
    const m = writingRoutes.commitMessage;
    f.peer.denied.add(m.modelId);
    const catalog = (await f.refresh("local")).models?.models;
    expect(catalog?.find((entry) => entry.id === m.modelId)).toEqual(
      writingCatalogs.local.find((entry) => entry.id === m.modelId),
    );
    const sent = request("commitMessage", thread, "A change");
    const refused = accepted(await f.generate(sent), "writingGenerated");
    expect(refused).toMatchObject({
      task: "commitMessage",
      model: m,
      sourceVersion: "5",
      outcome: {
        kind: "refused",
        refusal: {
          class: "operationRejected",
          executorError: `Model ${m.modelId} is not available to this account`,
        },
      },
    });
    expect(f.calls("commitMessage")).toEqual([f.expected(sent, m).call]);
    expect(await f.draft(thread, "commitMessage")).toBeNull();
    // A model the catalog itself marks unavailable is refused before any request is sent.
    await f.select("pullRequestText", { instanceId: "local", modelId: "retired", options: {} });
    expect(
      accepted(
        await f.generate(request("pullRequestText", f.project, "A change")),
        "writingGenerated",
      ).outcome,
    ).toEqual({
      kind: "refused",
      refusal: { class: "modelUnavailable", executorError: "Retired by the provider" },
    });
    expect(f.calls("pullRequestText")).toEqual([]);
    // The other purposes still work, and the coding attempt is bound as it was.
    for (const task of ["threadTitle", "transcriptCleanup"] as const) {
      const target = task === "threadTitle" ? thread : f.project;
      const other = request(
        task,
        target,
        "Other text",
        task === "threadTitle" ? before.thread.version : "0",
      );
      expect(accepted(await f.generate(other), "writingGenerated").outcome).toMatchObject({
        kind: "completed",
        text: f.expected(other, writingRoutes[task]).text,
        status: "applied",
      });
    }
    const after = await f.conversation(started.threadId);
    expect({ ...after, thread: null }).toEqual({ ...before, thread: null });
    expect((await f.refresh("local")).models?.models).toEqual(catalog);
  });
}, 120000);

test("4. A late title and a lost reply", async () => {
  await writingCase(async (f) => {
    await selectRoutes(f);
    const started = await f.startThread();
    const thread: WritingTarget = {
      kind: "thread",
      projectId: f.projectId,
      threadId: started.threadId,
    };
    const before = await f.conversation(started.threadId);
    // The title reply is held at the peer while a person renames the thread.
    const releaseTitle = f.peer.hold((call) => call.task === "threadTitle");
    const titleRequest = request("threadTitle", thread, "The conversation", before.thread.version);
    const titleId = commandId();
    const title = f.generate(titleRequest, titleId);
    await f.peer.ledger.until((call) => call.task === "threadTitle", 0, 30000, "the title request");
    const renamed = await f.rename(started.threadId, "Named by a person");
    releaseTitle();
    const stale = accepted(await title, "writingGenerated");
    const generated = f.expected(titleRequest, writingRoutes.threadTitle).text;
    expect(stale.outcome).toEqual({
      kind: "completed",
      text: generated,
      status: "stale",
      changed: ["destination"],
      destinationVersion: renamed.version,
    });
    expect((await f.conversation(started.threadId)).thread).toMatchObject({
      title: "Named by a person",
      version: renamed.version,
    });
    // Reading the stale result again does not send a second request or touch the title.
    expect(accepted(await f.generate(titleRequest, titleId), "writingGenerated")).toEqual(stale);

    // Another task's reply is lost: its connection ends while the peer still holds the answer.
    const k = commandId();
    const draftRequest = request("commitMessage", thread, "A change", "0", "7");
    const releaseDraft = f.peer.hold((call) => call.task === "commitMessage");
    const second = await f.connect();
    const lost = second.rpc("writing.generate", f.payload(draftRequest), k).then(
      () => "answered",
      () => "lost",
    );
    await f.peer.ledger.until(
      (call) => call.task === "commitMessage",
      0,
      30000,
      "the draft request",
    );
    await second.close();
    expect(await lost).toBe("lost");
    releaseDraft();
    // The same command, sent again, reads the stored draft. The model was asked once.
    const expected = f.expected(draftRequest, writingRoutes.commitMessage);
    const retried = accepted(await f.generate(draftRequest, k), "writingGenerated");
    expect(retried).toMatchObject({
      requestId: k,
      model: writingRoutes.commitMessage,
      sourceVersion: "7",
      outcome: {
        kind: "completed",
        text: expected.text,
        status: "applied",
        destinationVersion: "1",
      },
    });
    expect(accepted(await f.generate(draftRequest, k), "writingGenerated")).toEqual(retried);
    expect(await f.generate({ ...draftRequest, text: "Another change" }, k)).toMatchObject({
      kind: "rejected",
      failure: { kind: "idConflict" },
    });
    expect(f.calls("commitMessage")).toEqual([expected.call]);
    expect(f.calls("threadTitle")).toHaveLength(1);
    expect(await f.draft(thread, "commitMessage")).toMatchObject({
      text: expected.text,
      requestId: k,
    });
    const after = await f.conversation(started.threadId);
    expect(after.thread.title).toBe("Named by a person");
    expect({ ...after, thread: null }).toEqual({ ...before, thread: null });
  });
}, 120000);
