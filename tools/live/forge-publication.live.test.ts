// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { publishMarker, withPublishMarker } from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import {
  forgeHost,
  publicationScenario,
  repository,
  settled,
} from "../fixtures/forge/forge-publication";
import { commandId as command } from "../fixtures/shared/command-id";

const pullRequest = { title: "Publish the selected file", body: "First line\r\n" };
/** Git prints plain strings. The compared proofs carry the same text under a branded type. */
const same = (actual: unknown, expected: unknown) => expect(actual).toEqual(expected);
const includes = (actual: unknown, expected: object) => expect(actual).toMatchObject(expected);

test("1. Publish selected paths commits, pushes and links exactly what was asked (J-4.4)", async () => {
  await publicationScenario(async (f) => {
    console.log(Bun.spawnSync(["git", "--version"]).stdout.toString().trim());
    const work = await f.checkout("combined publication");
    writeFileSync(join(work.path, "version.txt"), "selected change\n");
    writeFileSync(join(work.path, "staged.txt"), "staged but not selected\n");
    work.git("add", "staged.txt");
    const device = await f.device(work.threadId);
    const operation = command();
    const request = work.publish({
      source: "feature/publish",
      createBranch: true,
      commit: { paths: ["version.txt"], message: "Publish the selected file" },
      push: true,
      pullRequest,
    });
    const receipt = accepted(
      await device.rpc("forge.publish", request, operation),
      "forgeOperation",
    );
    expect(receipt.operation.commandId).toBe(operation);
    const final = await device.progress(operation, settled);
    const { branch, commit, push, pullRequest: pull } = final.steps;
    if (
      branch.kind !== "done" ||
      commit.kind !== "done" ||
      push.kind !== "done" ||
      pull.kind !== "done"
    )
      throw Error("Combined publication left a step unsettled");
    const head = work.git("rev-parse", "HEAD");
    same(branch.proof, {
      step: "branch",
      checkedOutRef: work.git("symbolic-ref", "HEAD"),
      branch: request.source,
      parent: work.base,
      worktreeId: work.worktreeId,
    });
    expect(branch.proof.checkedOutRef).toBe("refs/heads/feature/publish");
    includes(commit.proof, {
      step: "commit",
      branch: request.source,
      worktreeId: work.worktreeId,
      parent: work.base,
      tree: work.git("rev-parse", "HEAD^{tree}"),
      oid: head,
      inBranchHistory: true,
      paths: work
        .git("diff-tree", "-r", "--no-commit-id", "--name-only", work.base, head)
        .split("\n"),
    });
    expect(commit.proof.paths).toEqual(["version.txt"]);
    expect(work.git("log", "-1", "--format=%B").trim()).toBe("Publish the selected file");
    // The unselected staged file is still staged and the selected file is clean.
    expect(work.git("status", "--porcelain").split("\n")).toEqual(["A  staged.txt"]);
    same(push.proof, {
      step: "push",
      branch: request.source,
      tip: head,
      origin: "pushed",
    });
    expect(f.remoteTip("feature/publish")).toBe(head);
    expect(f.acceptedUpdates()).toEqual([
      { old: "0".repeat(40), tip: head, ref: "refs/heads/feature/publish" },
    ]);
    same(pull.proof, {
      step: "pullRequest",
      source: request.source,
      target: request.target,
      number: 42,
      marker: operation,
      currentHead: head,
      verifiedMember: null,
      state: "open",
      publicationHead: head,
      origin: "created",
      evidence: "createReply",
    });
    expect(f.github.posts()).toBe(1);
    expect(f.peer.pulls).toEqual([
      {
        number: 42,
        state: "open",
        title: pullRequest.title,
        body: withPublishMarker(pullRequest.body, operation),
        head: "feature/publish",
        sha: head,
        base: "main",
      },
    ]);
    expect(f.peer.pulls[0]?.body).toBe("First line\r\n\n" + publishMarker(operation));
    // The signed read and the installed stream agree on every proof.
    expect(await device.operation(operation)).toEqual(final);
    const pullKey = { repository, number: 42 };
    const links = f.links(work.threadId);
    expect(links).toEqual([
      expect.objectContaining({
        threadId: work.threadId,
        pull: pullKey,
        projectId: work.projectId,
        url: `https://${forgeHost}/team/widget/pull/42`,
        title: pullRequest.title,
        repositoryName: "team/widget",
        source: request.source,
        target: request.target,
        lastState: "open",
        origin: "created",
        commandId: operation,
        stackPosition: 1,
      }),
    ]);
    expect(f.pullThreads(pullKey)).toEqual(links);
    // The same command and payload read the same book and add nothing outside.
    expect(
      accepted(await device.rpc("forge.publish", request, operation), "forgeOperation").operation,
    ).toEqual(final);
    expect(
      await device.rpc(
        "forge.publish",
        { ...request, commit: { ...request.commit, message: "Another message" } },
        operation,
      ),
    ).toMatchObject({ kind: "rejected", failure: { kind: "idConflict" } });
    expect(f.github.posts()).toBe(1);
    expect(f.acceptedUpdates()).toHaveLength(1);
  });
  await publicationScenario(async (f) => {
    const work = await f.checkout("single step publications");
    const device = await f.device(work.threadId);
    const omitted = { kind: "skipped", reason: "omitted" };
    writeFileSync(join(work.path, "version.txt"), "committed alone\n");
    const commitOnly = command();
    accepted(
      await device.rpc(
        "forge.publish",
        work.publish({ commit: { paths: ["version.txt"], message: "Commit alone" } }),
        commitOnly,
      ),
      "forgeOperation",
    );
    const committed = await device.progress(commitOnly, settled);
    expect(committed.steps).toMatchObject({
      branch: omitted,
      commit: { kind: "done" },
      push: omitted,
      pullRequest: omitted,
    });
    const head = work.git("rev-parse", "HEAD");
    expect(work.git("rev-parse", "HEAD~1")).toBe(work.base);
    expect(f.acceptedUpdates()).toEqual([]);
    expect(f.remoteTip(work.branch)).toBeNull();
    expect(f.github.posts()).toBe(0);

    const pushOnly = command();
    accepted(
      await device.rpc("forge.publish", work.publish({ push: true }), pushOnly),
      "forgeOperation",
    );
    const pushed = await device.progress(pushOnly, settled);
    expect(pushed.steps).toMatchObject({
      branch: omitted,
      commit: omitted,
      push: { kind: "done", proof: { tip: head, origin: "pushed" } },
      pullRequest: omitted,
    });
    expect(work.git("rev-parse", "HEAD")).toBe(head);
    expect(f.acceptedUpdates()).toEqual([
      { old: "0".repeat(40), tip: head, ref: "refs/heads/" + work.branch },
    ]);
    expect(f.github.posts()).toBe(0);

    const pullOnly = command();
    accepted(
      await device.rpc("forge.publish", work.publish({ pullRequest }), pullOnly),
      "forgeOperation",
    );
    const opened = await device.progress(pullOnly, settled);
    expect(opened.steps).toMatchObject({
      branch: omitted,
      commit: omitted,
      push: omitted,
      pullRequest: {
        kind: "done",
        proof: { number: 42, origin: "created", evidence: "createReply", publicationHead: head },
      },
    });
    expect(work.git("rev-parse", "HEAD")).toBe(head);
    expect(f.acceptedUpdates()).toHaveLength(1);
    expect(f.github.posts()).toBe(1);
  });
}, 480000);

test(
  "2. Skip the clean commit and leave the branch where it was (S-WORK-012)",
  () =>
    publicationScenario(async (f) => {
      const work = await f.checkout("clean selection");
      const device = await f.device(work.threadId);
      const count = work.git("rev-list", "--count", "HEAD");
      const operation = command();
      const receipt = accepted(
        await device.rpc(
          "forge.publish",
          work.publish({
            commit: { paths: ["version.txt"], message: "Nothing to add" },
            push: true,
          }),
          operation,
        ),
        "forgeOperation",
      );
      includes(receipt.operation.steps.commit, { kind: "skipped", reason: "noChanges" });
      const final = await device.progress(operation, settled);
      includes(final.steps, {
        branch: { kind: "skipped", reason: "omitted" },
        commit: { kind: "skipped", reason: "noChanges" },
        push: { kind: "done", proof: { tip: work.base, origin: "pushed" } },
        pullRequest: { kind: "skipped", reason: "omitted" },
      });
      expect(work.git("rev-parse", "refs/heads/" + work.branch)).toBe(work.base);
      expect(work.git("rev-list", "--count", "HEAD")).toBe(count);
      expect(f.remoteTip(work.branch)).toBe(work.base);
      expect(f.github.posts()).toBe(0);
    }),
  300000,
);

test("3. Refused push keeps the commit, and a push whose result was lost is observed (S-WORK-014)", async () => {
  await publicationScenario(async (f) => {
    const work = await f.checkout("refused push");
    f.refusePushes(work.branch);
    writeFileSync(join(work.path, "version.txt"), "kept locally\n");
    const device = await f.device(work.threadId);
    const operation = command();
    accepted(
      await device.rpc(
        "forge.publish",
        work.publish({
          commit: { paths: ["version.txt"], message: "Keep this commit" },
          push: true,
          pullRequest,
        }),
        operation,
      ),
      "forgeOperation",
    );
    const refused = await device.progress(operation, (p) => p.steps.push.kind === "failed");
    const head = work.git("rev-parse", "HEAD");
    includes(refused.steps, {
      commit: { kind: "done", proof: { oid: head, parent: work.base } },
      push: { kind: "failed", reason: "remoteRejected" },
      pullRequest: { kind: "waiting" },
    });
    expect(head).not.toBe(work.base);
    expect(work.git("rev-parse", "refs/heads/" + work.branch)).toBe(head);
    expect(f.remoteTip(work.branch)).toBeNull();
    expect(f.acceptedUpdates()).toEqual([]);
    // The worker has stopped on the failed step, so no later request can follow.
    expect(await device.operation(operation)).toEqual(refused);
    expect(f.github.posts()).toBe(0);
  });
  await publicationScenario(async (f) => {
    const work = await f.checkout("lost push result");
    writeFileSync(join(work.path, "version.txt"), "pushed before the restart\n");
    const first = await f.device(work.threadId);
    await f.tool.control("holdResult", { step: "push" });
    const operation = command();
    accepted(
      await first.rpc(
        "forge.publish",
        work.publish({
          commit: { paths: ["version.txt"], message: "Push before the restart" },
          push: true,
        }),
        operation,
      ),
      "forgeOperation",
    );
    const issued = await f.signal(operation, "push", "issued");
    const held = await f.held(operation, "push");
    expect(held.attempt).toBe(issued.attempt);
    expect(held.kind).toBe("proof");
    const head = work.git("rev-parse", "HEAD");
    expect(f.remoteTip(work.branch)).toBe(head);
    includes((await first.operation(operation)).steps.push, {
      kind: "issued",
      attemptId: issued.attempt,
    });
    const since = f.tool.log.items.length;
    await f.tool.restart(false);
    const verify = await f.signal(operation, "push", "verify", since);
    expect(verify.attempt).toBe(issued.attempt);
    await f.signal(operation, "push", "done", since);
    const second = await f.device(work.threadId);
    includes((await second.operation(operation)).steps, {
      commit: { kind: "done", proof: { oid: head } },
      push: { kind: "done", proof: { tip: head, origin: "observed" } },
    });
    expect(f.acceptedUpdates()).toEqual([
      { old: "0".repeat(40), tip: head, ref: "refs/heads/" + work.branch },
    ]);
  });
}, 480000);

test("4. Reuse an existing PR, and wait when two open PRs match (S-WORK-015)", async () => {
  const offered = (branch: string, number: number) => ({
    number,
    state: "open" as const,
    title: "Opened on GitHub",
    body: "",
    head: branch,
    sha: null,
    base: "main",
  });
  await publicationScenario(async (f) => {
    const work = await f.checkout("existing pull request");
    f.peer.pulls.push(offered(work.branch, 17));
    const device = await f.device(work.threadId);
    const operation = command();
    accepted(
      await device.rpc("forge.publish", work.publish({ push: true, pullRequest }), operation),
      "forgeOperation",
    );
    const final = await device.progress(operation, settled);
    includes(final.steps.pullRequest, {
      kind: "done",
      proof: {
        number: 17,
        origin: "existing",
        evidence: "currentHead",
        currentHead: work.base,
        publicationHead: work.base,
        marker: null,
      },
    });
    expect(f.github.posts()).toBe(0);
    includes(f.links(work.threadId), [
      { pull: { repository, number: 17 }, origin: "existing", stackPosition: 1 },
    ]);
  });
  await publicationScenario(async (f) => {
    const work = await f.checkout("ambiguous pull requests");
    f.peer.pulls.push(offered(work.branch, 17), offered(work.branch, 9));
    f.peer.pageSize = 1;
    const device = await f.device(work.threadId);
    const operation = command();
    accepted(
      await device.rpc("forge.publish", work.publish({ push: true, pullRequest }), operation),
      "forgeOperation",
    );
    const blocked = await device.progress(
      operation,
      (p) => p.steps.pullRequest.kind === "waiting" && !!p.steps.pullRequest.blocked,
    );
    includes(blocked.steps, {
      push: { kind: "done" },
      pullRequest: { kind: "waiting", blocked: { reason: "ambiguous", numbers: [9, 17] } },
    });
    // Both pages were read before the worker stopped.
    expect(f.github.calls("GET", /\/pulls\?.*page=2/)).toBe(1);
    expect(await device.operation(operation)).toEqual(blocked);
    expect(f.github.posts()).toBe(0);
    expect(f.links(work.threadId)).toEqual([]);
  });
}, 480000);

test(
  "5. Lost PR creation is recovered once by its marker after a restart (S-WORK-016)",
  () =>
    publicationScenario(async (f) => {
      const work = await f.checkout("lost creation");
      f.peer.dropCreate = true;
      await f.tool.control("holdResult", { step: "pullRequest" });
      const first = await f.device(work.threadId);
      const operation = command();
      accepted(
        await first.rpc("forge.publish", work.publish({ push: true, pullRequest }), operation),
        "forgeOperation",
      );
      const issued = await f.signal(operation, "pullRequest", "issued");
      await f.held(operation, "pullRequest");
      expect(f.github.posts()).toBe(1);
      expect(f.peer.pulls.map((pull) => pull.number)).toEqual([42]);
      // The daemon's signal and this device's subscription are separate streams. Wait for the
      // device's own installed state; the held worker keeps the step issued until the restart.
      const shown = await first.progress(
        operation,
        (progress) => progress.steps.pullRequest.kind === "issued",
      );
      includes(shown.steps.pullRequest, { kind: "issued", attemptId: issued.attempt });
      // The device stops reading before any terminal state exists.
      includes(first.states.items.at(-1)?.steps.pullRequest, { kind: "issued" });
      await first.close();
      const since = f.tool.log.items.length;
      await f.tool.restart(false);
      const verify = await f.signal(operation, "pullRequest", "verify", since);
      expect(verify.attempt).toBe(issued.attempt);
      // The recovered writer reads every state once and finds nothing yet.
      await f.github.answered("GET", /\/pulls\?state=all/, 1);
      const second = await f.device(work.threadId);
      const waiting = await second.operation(operation);
      includes(waiting.steps, {
        push: { kind: "done", proof: { tip: work.base } },
        pullRequest: { kind: "verify", attemptId: issued.attempt },
      });
      expect(f.links(work.threadId)).toEqual([]);
      // GitHub now shows the pull request: closed, and its branch has moved on.
      const moved = "f".repeat(40);
      const [created] = f.peer.pulls;
      if (!created) throw Error("The peer kept no pull request");
      created.state = "closed";
      created.sha = moved;
      f.peer.hidden.clear();
      await f.tool.control("advanceClock", { by: 120_000 });
      const done = await second.progress(operation, settled);
      includes(done.steps.pullRequest, {
        kind: "done",
        proof: {
          number: 42,
          state: "closed",
          marker: operation,
          origin: "created",
          evidence: "marker",
          currentHead: moved,
          publicationHead: work.base,
        },
      });
      expect(f.github.calls("GET", /\/pulls\?state=all/)).toBe(2);
      expect(f.github.posts()).toBe(1);
      const pull = { repository, number: 42 };
      const links = f.links(work.threadId);
      includes(links, [
        {
          threadId: work.threadId,
          pull,
          origin: "recovered",
          lastState: "closed",
          commandId: operation,
        },
      ]);
      expect(links).toHaveLength(1);
      expect(f.pullThreads(pull)).toEqual(links);
      await second.close();
      const third = await f.device(work.threadId);
      expect(await third.operation(operation)).toEqual(done);
      // Sending the original command again reads the same book and links nothing new.
      expect(
        accepted(
          await third.rpc("forge.publish", work.publish({ push: true, pullRequest }), operation),
          "forgeOperation",
        ).operation,
      ).toEqual(done);
      expect(f.links(work.threadId)).toEqual(links);
      expect(f.pullThreads(pull)).toEqual(links);
      expect(f.github.posts()).toBe(1);
    }),
  300000,
);

test(
  "6. Edit a known PR once, report the losing draft, and read back a lost reply",
  () =>
    publicationScenario(async (f) => {
      const work = await f.checkout("edited pull request");
      const publication = command();
      const owner = await f.device(work.threadId);
      accepted(
        await owner.rpc("forge.publish", work.publish({ push: true, pullRequest }), publication),
        "forgeOperation",
      );
      await owner.progress(publication, settled);
      await f.grantMobile(work.projectId, "workspace.change");
      const mobile = await f.device(work.threadId, "mobile");
      const pull = { repository, number: 42 };
      const rawBody = withPublishMarker(pullRequest.body, publication);
      const seen = { title: pullRequest.title, rawBody };
      const edit = (changes: object, baseline = seen) => ({
        threadId: work.threadId,
        projectId: work.projectId,
        pull,
        seen: baseline,
        changes,
      });
      const ids = [command(), command()] as const;
      const drafts = [{ title: "From the desk" }, { title: "From the phone" }] as const;
      const replies = await Promise.all([
        owner.rpc("forge.editPull", edit(drafts[0]), ids[0]),
        mobile.rpc("forge.editPull", edit(drafts[1]), ids[1]),
      ]);
      const edits = replies.map((reply) => accepted(reply, "forgeEdit").edit);
      const won = edits.findIndex((item) => item.disposition === "verified");
      const lost = 1 - won;
      const winner = edits[won],
        loser = edits[lost];
      if (winner?.disposition !== "verified" || loser?.disposition !== "conflict")
        throw Error("Expected one saved edit and one conflict: " + JSON.stringify(edits));
      // One PATCH carried only the winning title.
      expect(f.peer.patches).toEqual([drafts[won]]);
      includes(winner, {
        key: { threadId: work.threadId, pull },
        commandId: ids[won],
        draft: drafts[won],
        current: { title: drafts[won]?.title, body: pullRequest.body, rawBody },
      });
      includes(loser, {
        commandId: ids[lost],
        draft: drafts[lost],
        current: { title: drafts[won]?.title, body: pullRequest.body, rawBody },
      });
      expect(f.peer.pulls[0]?.title).toBe(drafts[won]?.title);

      // The winner reopens with the saved values and edits the other field.
      const devices = [owner, mobile] as const;
      await devices[won]?.close();
      const reopened = await f.device(work.threadId, won === 0 ? "owner" : "mobile");
      const bodyEdit = command();
      const baseline = { title: winner.current.title, rawBody: winner.current.rawBody };
      const newBody = "Second body\n";
      f.peer.dropEdit = { failReads: 1 };
      const unsettled = accepted(
        await reopened.rpc("forge.editPull", edit({ body: newBody }, baseline), bodyEdit),
        "forgeEdit",
      ).edit;
      includes(unsettled, { disposition: "verify", commandId: bodyEdit, draft: { body: newBody } });
      const savedBody = withPublishMarker(newBody, publication);
      expect(f.peer.patches).toEqual([drafts[won], { body: savedBody }]);
      expect(
        accepted(
          await reopened.rpc("forge.editOperation", {
            threadId: work.threadId,
            operationId: bodyEdit,
          }),
          "forgeEdit",
        ).edit,
      ).toEqual(unsettled);
      const before = Date.now();
      const readback = accepted(
        await reopened.rpc("forge.editPull", edit({ body: newBody }, baseline), bodyEdit),
        "forgeEdit",
      ).edit;
      if (readback.disposition !== "verified") throw Error("The same command did not read back");
      includes(readback.current, { title: drafts[won]?.title, body: newBody, rawBody: savedBody });
      expect(readback.current.rawBody.endsWith("\n" + publishMarker(publication))).toBe(true);
      expect(readback.current.checkedAt).toBeGreaterThan(before - 600_000);
      expect(f.peer.patches).toHaveLength(2);
      expect(f.peer.pulls[0]?.body).toBe(savedBody);
      expect(
        await reopened.rpc("forge.editPull", edit({ body: "Another body" }, baseline), bodyEdit),
      ).toMatchObject({ kind: "rejected", failure: { kind: "idConflict" } });
      expect(f.peer.patches).toHaveLength(2);
    }),
  300000,
);
