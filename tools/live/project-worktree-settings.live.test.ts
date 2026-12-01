// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  DeviceIdSchema,
  ObjectVersionSchema,
  SettingReadSchema,
  type RemoteSettingTarget,
  type SettingRead,
  type SettingWrite,
} from "@kraka/protocol";
import { hashId } from "@kraka/environment";
import {
  SettingsRuntime,
  newTaskDefault,
  newTaskRead,
  type SettingsPeer,
} from "@kraka/client-runtime";
import { sendFirstTask } from "@kraka/cli-client";
import { SqliteSettingsStorage } from "@kraka/cli-client";
import { accepted } from "../fixtures/common/writer-fixture";
import { fixtureSigner } from "../fixtures/common/local-owner-client";
import { peer } from "../fixtures/worktree/isolated-start";
import { commandId } from "../fixtures/common/paired-project";
import {
  projectSettingsHost,
  type ProjectSettingsHost,
} from "../fixtures/project/project-settings";
import { withState } from "../fixtures/shared/replay-process";
import { git } from "../fixtures/worktree/worktree-lifecycle";
import { settled } from "../fixtures/shared/settled";

const deadline = 180000;
let versionsPrinted = false;
function suite(
  options: Parameters<typeof projectSettingsHost>[1],
  run: (f: ProjectSettingsHost) => Promise<void>,
) {
  return () =>
    withState(async (dir) => {
      const f = await projectSettingsHost(dir, options);
      if (!versionsPrinted) {
        versionsPrinted = true;
        console.log(`Tool versions: bun ${Bun.version}; ${f.repo.version}`);
      }
      try {
        await run(f);
      } catch (error) {
        console.error(f.diagnostics());
        throw error;
      } finally {
        // Held claims end with the writer. Clients close first, the roots are removed last.
        await f.close();
      }
    });
}
const zero = v.parse(ObjectVersionSchema, "0");
type Field = SettingRead["field"];
const query = (field: Field, target: RemoteSettingTarget, checkout: SettingRead["checkout"]) =>
  v.parse(SettingReadSchema, { field, target, checkout });
type Session = ProjectSettingsHost["owner"];
async function read(
  f: ProjectSettingsHost,
  client: Pick<Session, "rpc">,
  field: Field,
  target: RemoteSettingTarget,
  checkout: SettingRead["checkout"] = null,
) {
  return (await f.result(client, "settingRead", "settings.read", query(field, target, checkout)))
    .readback;
}
/** A session write. The committed-field signal is armed before the request leaves. */
async function write(
  f: ProjectSettingsHost,
  field: Field,
  target: RemoteSettingTarget,
  change: unknown,
) {
  const address = query(field, target, null);
  const before = await read(f, f.owner, field, target);
  const id = commandId(),
    committed = f.committed(id, f.events.items.length);
  const receipt = await f.owner.rpc(
    "settings.write",
    { ...address, baseVersion: before.fieldVersion, change } as never,
    id,
  );
  await committed;
  const saved = accepted(receipt, "settingSaved").readback;
  expect(saved).toMatchObject({ field, target, atLayer: change });
  return saved;
}
/** A device's own settings runtime: its storage, its command IDs and its installed readbacks. */
async function runtime<T>(
  f: ProjectSettingsHost,
  name: string,
  device: string,
  peer: SettingsPeer,
  run: (view: SettingsRuntime) => Promise<T>,
) {
  const storage = new SqliteSettingsStorage(join(f.dir, `${name}.sqlite`));
  try {
    const view = new SettingsRuntime(storage, v.parse(DeviceIdSchema, device), commandId);
    await view.authorize(f.targets.environment.environmentId, peer);
    return await run(view);
  } finally {
    storage.close();
  }
}
async function submit(
  view: SettingsRuntime,
  field: Field,
  target: RemoteSettingTarget,
  explicitChoice: unknown,
) {
  const [row] = await view.submitSettings({
    members: [{ target }],
    field,
    explicitChoice: explicitChoice as SettingWrite["change"],
    checkoutContext: null,
  });
  expect(row).toMatchObject({
    status: "saved",
    visible: { field, target, atLayer: explicitChoice },
  });
  return row;
}
const set = (value: unknown) => ({ kind: "set" as const, value });
const prefix = (name: string) => set({ kind: "fixedPrefix", prefix: name });
const head = (path: string) => git(path, "rev-parse", "HEAD");
const branch = (path: string) => git(path, "symbolic-ref", "--short", "HEAD");

test(
  "1. Checkout ownership (S-CLIENT-021)",
  suite({}, async (f) => {
    const { environment, project } = f.targets;
    const a = f.targets.checkout((await f.startCheckout()).worktreeId),
      b = f.targets.checkout((await f.startCheckout()).worktreeId);
    const appearance = ["projectName", "projectIcon", "projectActions"] as const;
    const fields = [...appearance, "worktreeBranchNaming"] as const;
    // Nothing is overridden yet. Every layer is absent and the built-in value has no source version.
    for (const checkout of [a, b])
      for (const field of fields)
        expect(await read(f, f.phone, field, project, checkout)).toMatchObject({
          atLayer: { kind: "absent" },
          fieldVersion: "0",
          effective: { source: { kind: "builtin" }, sourceVersion: null },
        });
    await write(f, "worktreeBranchNaming", environment, prefix("env"));
    const actions = [
      { id: "build", label: "Build", command: "bun run build" },
      { id: "test", label: "Test", command: "bun test" },
    ];
    const projectChoice = {
      projectName: "Notes",
      projectIcon: "notebook",
      projectActions: actions,
    };
    const override = {
      projectName: "Notes A",
      projectIcon: "pencil",
      projectActions: [actions[1], { id: "lint", label: "Lint", command: "bun run lint" }],
      worktreeBranchNaming: { kind: "fixedPrefix", prefix: "a" },
    };
    // The owner device writes the project. The command-line identity overrides checkout A only.
    await runtime(f, "desktop", f.owner.deviceId, f.owner.peer, async (desktop) => {
      for (const field of appearance)
        await submit(desktop, field, project, set(projectChoice[field]));
    });
    await runtime(f, "cli", fixtureSigner.deviceId, f.cliPeer, async (cli) => {
      for (const field of fields) await submit(cli, field, a, set(override[field]));
    });
    await runtime(f, "phone", f.phone.deviceId, f.phone.peer, async (phone) => {
      for (const field of fields)
        expect(await phone.read(query(field, project, a))).toMatchObject({
          checkout: a,
          effective: { value: override[field], source: a, sourceVersion: "1" },
        });
      for (const field of appearance)
        expect(await phone.read(query(field, project, b))).toMatchObject({
          checkout: b,
          atLayer: set(projectChoice[field]),
          effective: { value: projectChoice[field], source: project, sourceVersion: "1" },
        });
      expect(await phone.read(query("worktreeBranchNaming", project, b))).toMatchObject({
        atLayer: { kind: "absent" },
        effective: { value: prefix("env").value, source: environment, sourceVersion: "1" },
      });
      // B has no layer of its own.
      for (const field of fields)
        expect(await phone.read(query(field, b, null))).toMatchObject({
          atLayer: { kind: "absent" },
          fieldVersion: "0",
        });
    });
    await runtime(f, "cli", fixtureSigner.deviceId, f.cliPeer, async (cli) => {
      for (const field of fields) await submit(cli, field, a, { kind: "absent" });
    });
    for (const field of appearance)
      expect(await read(f, f.phone, field, a)).toMatchObject({
        atLayer: { kind: "absent" },
        fieldVersion: "2",
        effective: { value: projectChoice[field], source: project, sourceVersion: "1" },
      });
    expect(await read(f, f.phone, "worktreeBranchNaming", a)).toMatchObject({
      atLayer: { kind: "absent" },
      fieldVersion: "2",
      effective: { value: prefix("env").value, source: environment, sourceVersion: "1" },
    });
    // The same list, decoded separately and sent at a base that is now stale, is not a new choice.
    const before = await read(f, f.phone, "projectActions", project);
    const again = accepted(
      await f.owner.rpc("settings.write", {
        ...query("projectActions", project, null),
        baseVersion: zero,
        change: JSON.parse(JSON.stringify(set(actions))),
      } as never),
      "settingSaved",
    ).readback;
    expect(again).toMatchObject({ fieldVersion: "1", readVersion: before.readVersion });
    expect(await read(f, f.phone, "projectActions", project)).toEqual(before);
    // A different order at the same stale base is a different choice and is refused.
    expect(
      await f.owner.rpc("settings.write", {
        ...query("projectActions", project, null),
        baseVersion: zero,
        change: set([...actions].reverse()),
      } as never),
    ).toMatchObject({ kind: "rejected", failure: { kind: "settingVersionConflict" } });
  }),
  deadline,
);

test(
  "2. Reset and source parity (S-CLIENT-022, S-CLIENT-026)",
  suite({}, async (f) => {
    const { environment, project } = f.targets;
    const first = await f.startCheckout(),
      second = await f.startCheckout();
    const a = f.targets.checkout(first.worktreeId),
      b = f.targets.checkout(second.worktreeId);
    const declare = (checkout: typeof first, mode: string) =>
      writeFileSync(
        join(checkout.claim.directory.realPath, "kraka.json"),
        JSON.stringify({ directoryMode: mode }),
      );
    declare(first, "worktree");
    declare(second, "worktree");
    const local = await write(f, "directoryMode", project, set("local"));
    expect(local.effective).toMatchObject({ value: "local", source: project });
    expect((await read(f, f.phone, "directoryMode", project, a)).effective).toMatchObject({
      value: "local",
      source: project,
    });
    await write(f, "directoryMode", project, { kind: "absent" });
    const generation = first.claim.directory.binding.generation;
    const declaration = { ...a, kind: "repository", path: "kraka.json", generation };
    const expected = {
      atLayer: { kind: "absent" },
      fieldVersion: "2",
      effective: { value: "worktree", source: declaration, sourceVersion: "1" },
    };
    expect(await read(f, f.owner, "directoryMode", environment)).toMatchObject({
      atLayer: { kind: "absent" },
      fieldVersion: "0",
    });
    // The settings page and the new-task entry of the second device ask for checkout A.
    const page = await runtime(f, "phone", f.phone.deviceId, f.phone.peer, (phone) =>
      phone.read(query("directoryMode", project, a)),
    );
    expect(page).toMatchObject(expected);
    const request = newTaskRead("directoryMode", project as never, a as never);
    const entry = newTaskDefault(request, await f.phone.rpc("settings.read", request));
    expect(entry).toMatchObject(expected);
    expect(entry?.effective).toEqual(page?.effective as never);
    // A read of the project alone borrows neither checkout's file.
    expect(await read(f, f.phone, "directoryMode", project)).toMatchObject({
      atLayer: { kind: "absent" },
      effective: { value: "local", source: { kind: "builtin" }, sourceVersion: null },
    });
    expect((await read(f, f.phone, "directoryMode", project, b)).effective.source).toMatchObject({
      kind: "repository",
      worktreeId: b.worktreeId,
    });
    // The command-line new-task entry starts from A: the inherited mode isolates the task and the
    // claim records A as the checkout its settings were read at.
    const from = f.events.items.length;
    const task = await sendFirstTask(
      f.cli,
      join(f.dir, "new-task.sqlite"),
      "from-a",
      f.environmentId,
      "fixture",
      {
        projectId: f.projectId,
        checkout: { kind: "inherit", context: a as never, generation },
        content: f.content,
      },
    );
    const started = accepted(task.receipt, "threadStarted");
    const created = v.parse(v.object({ worktreeId: v.string() }), task.request.payload).worktreeId;
    await f.ready(created, from);
    await f.ended(started.roundId, from);
    expect(f.claim(created)).toMatchObject({
      claim: { threadId: started.threadId, phase: { kind: "ready" } },
      newWork: {
        sourceBinding: {
          worktreeId: a.worktreeId,
          generation,
          directoryId: first.claim.directory.binding.directoryId,
        },
      },
    });
  }),
  deadline,
);

test(
  "3. Defaults on disk (J-2.1)",
  suite({ modules: true }, async (f) => {
    const pins = f.repo.pins;
    if (!pins) throw Error("Missing submodule pins");
    const initial = { branch: branch(f.repo.path), head: head(f.repo.path) };
    expect(initial.head).not.toBe(f.repo.feature);
    const worktreeId = crypto.randomUUID();
    await f.result(f.owner, "worktreeBaseSelected", "worktree.prepare", {
      projectId: f.projectId,
      worktreeId,
      branch: null,
      baseRef: "feature",
    });
    const { thread } = await f.startCheckout(worktreeId);
    const { view, detail } = await f.inspect(worktreeId);
    const generated = `kraka/wt-${worktreeId.replaceAll("-", "")}`;
    expect(view).toMatchObject({
      availability: "usable",
      status: {
        threadId: thread.threadId,
        projectId: f.projectId,
        branch: generated,
        generation: "1",
        phase: {
          kind: "ready",
          origin: { kind: "selected", ref: "feature", commit: f.repo.feature },
        },
      },
    });
    const path = join(f.stateDirectory, "worktrees", hashId(f.projectId), hashId(worktreeId));
    expect(detail.path).toBe(path);
    expect(realpathSync.native(path)).toBe(path);
    expect(detail.settings).toEqual({
      worktreeLocation: { kind: "default" },
      worktreeBranchNaming: { kind: "generated" },
      worktreeSubmodules: "recursive",
    });
    // Git itself reports the commit, the branch and both pinned modules of the new checkout.
    expect(head(path)).toBe(f.repo.feature);
    expect(branch(path)).toBe(generated);
    expect(generated).toMatch(/^kraka\/wt-[0-9a-f]{32}$/);
    expect(head(join(path, "modules/outer"))).toBe(pins.outer);
    expect(head(join(path, "modules/outer/inner"))).toBe(pins.inner);
    expect(git(path, "submodule", "status", "--recursive").split("\n")).toEqual([
      expect.stringMatching(new RegExp(`^ ${pins.outer} modules/outer`)),
      expect.stringMatching(new RegExp(`^ ${pins.inner} modules/outer/inner`)),
    ]);
    const built = f.claim(worktreeId);
    const builtin = { source: { kind: "builtin" }, version: null };
    expect(built.newWork).toEqual({
      snapshotVersion: zero,
      sourceBinding: null,
      sources: {
        worktreeLocation: builtin,
        worktreeBranchNaming: builtin,
        worktreeSubmodules: builtin,
      },
    } as never);
    expect(f.thread(thread.threadId)).toMatchObject({
      id: thread.threadId,
      projectId: f.projectId,
      worktreeId,
      directory: { kind: "managedWorktree", worktreeId, ownerThreadId: thread.threadId },
    });
    // The executor was handed the same directory.
    expect(realpathSync.native(peer(f.state, thread.deliveryId).cwd)).toBe(path);
    expect({ branch: branch(f.repo.path), head: head(f.repo.path) }).toEqual(initial);
  }),
  deadline,
);

test(
  "4. Changes affect the next claim",
  suite({ modules: true }, async (f) => {
    const { environment, project } = f.targets;
    const source = await f.startCheckout();
    const a = f.targets.checkout(source.worktreeId);
    const generation = source.claim.directory.binding.generation;
    const from = { worktreeId: source.worktreeId, generation };
    // A short root keeps the deepest module path inside the Windows limit.
    const customRoot = join(f.dir, "w");
    mkdirSync(customRoot);
    const custom = { kind: "custom", path: customRoot };
    const location = await write(f, "worktreeLocation", environment, set(custom));
    await write(f, "worktreeBranchNaming", project, prefix("task"));
    writeFileSync(
      join(source.claim.directory.realPath, "kraka.json"),
      JSON.stringify({ worktreeSubmodules: "topLevel" }),
    );
    // The location belongs to the environment. A checkout cannot carry it. A strict client cannot
    // even encode the write, so the raw request goes through the command socket.
    const refused = await f.cli.send(
      "settings.write",
      {
        field: "worktreeLocation",
        target: a,
        checkout: null,
        baseVersion: zero,
        change: set({ kind: "custom", path: join(f.dir, "elsewhere") }),
      },
      commandId(),
      2,
    );
    expect(refused.receipt).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
    expect(await read(f, f.phone, "worktreeLocation", environment)).toEqual({
      ...location,
      readVersion: expect.any(String),
    } as never);
    const select = (worktreeId: string, source = from) => ({
      projectId: f.projectId,
      worktreeId,
      branch: null,
      baseRef: "feature",
      source,
    });
    // A generation the host never verified selects nothing.
    expect(
      (
        await f.cli.send(
          "worktree.prepareFromCheckout",
          select(crypto.randomUUID(), { ...from, generation: "2" as never }),
        )
      ).receipt,
    ).toMatchObject({ kind: "rejected", failure: { kind: "idConflict" } });
    const first = crypto.randomUUID(),
      prepareId = commandId(),
      startId = commandId();
    const selected = await f.cli.send("worktree.prepareFromCheckout", select(first), prepareId);
    expect(accepted(selected.receipt, "worktreeSourceSelected")).toMatchObject(select(first));
    await f.hold(`claimed:${first}`);
    await f.drop(startId);
    const since = f.events.items.length;
    const start = { projectId: f.projectId, worktreeId: first, content: f.content };
    expect(await settled(f.cli.send("thread.start", start, startId))).toThrow();
    expect(await f.dropped(startId, since)).toMatchObject({ kind: "accepted" });
    await f.reached("claimed", first, since);
    // The claim is committed and no Git writer has run for it. Its inputs are already frozen.
    const frozen = f.claim(first);
    const original = f.repo.feature;
    const taskBranch = `task-${first.replaceAll("-", "").slice(-8)}`;
    expect(frozen).toMatchObject({
      claim: {
        branch: taskBranch,
        generation: "1",
        phase: { kind: "building", origin: { kind: "selected", ref: "feature", commit: original } },
        settings: {
          worktreeLocation: custom,
          worktreeBranchNaming: prefix("task").value,
          worktreeSubmodules: "topLevel",
        },
      },
      newWork: {
        sourceBinding: {
          ...from,
          directoryId: source.claim.directory.binding.directoryId,
        },
        sources: {
          worktreeLocation: { source: environment, version: "1" },
          worktreeBranchNaming: { source: project, version: "1" },
          worktreeSubmodules: {
            source: { ...a, kind: "repository", path: "kraka.json", generation },
            version: "1",
          },
        },
      },
    });
    const acceptedAt = v.parse(ObjectVersionSchema, frozen.newWork?.snapshotVersion);
    // While the claim is held the source checkout changes its choice and the source ref moves.
    const none = await write(f, "worktreeSubmodules", a, set("none"));
    expect(BigInt(none.readVersion)).toBeGreaterThan(BigInt(acceptedAt));
    git(f.repo.path, "branch", "-f", "feature", "main");
    const moved = git(f.repo.path, "rev-parse", "refs/heads/feature");
    expect(moved).not.toBe(original);
    // The reply was lost. The same command returns its first receipt and resolves nothing again.
    const stored = f.receipt(startId)?.receipt;
    const cli = await f.reconnectCli();
    const retried = await cli.send("thread.start", start, startId);
    expect(retried.receipt).toEqual(stored as never);
    const thread = accepted(retried.receipt, "threadStarted");
    expect(
      (await cli.send("worktree.prepareFromCheckout", select(first), prepareId)).receipt,
    ).toEqual(selected.receipt);
    expect(f.claim(first).newWork).toEqual(frozen.newWork);
    await f.release(`claimed:${first}`);
    await f.ready(first, since);
    await f.ended(thread.roundId, since);
    const path = join(realpathSync.native(customRoot), hashId(f.projectId), hashId(first));
    const kept = await f.inspect(first);
    expect(kept.detail.path).toBe(path);
    expect(head(path)).toBe(original);
    expect(branch(path)).toBe(taskBranch);
    expect(readFileSync(join(path, "modules/outer/outer.txt"), "utf8")).toBe("outer\n");
    expect(readdirSync(join(path, "modules/outer/inner"))).toEqual([]);
    // A new claim with the same selection reads the checkout's new choice and the ref's new commit.
    const next = crypto.randomUUID(),
      later = f.events.items.length;
    accepted(
      (await cli.send("worktree.prepareFromCheckout", select(next))).receipt,
      "worktreeSourceSelected",
    );
    const second = accepted(
      (await cli.send("thread.start", { ...start, worktreeId: next })).receipt,
      "threadStarted",
    );
    await f.ready(next, later);
    await f.ended(second.roundId, later);
    const fresh = f.claim(next);
    expect(fresh).toMatchObject({
      claim: {
        phase: { kind: "ready", origin: { kind: "selected", ref: "feature", commit: moved } },
        settings: { worktreeLocation: custom, worktreeSubmodules: "none" },
      },
      newWork: {
        sourceBinding: { worktreeId: source.worktreeId, generation },
        sources: { worktreeSubmodules: { source: a, version: "1" } },
      },
    });
    const freshPath = fresh.directory.realPath;
    expect(freshPath).toBe(
      join(realpathSync.native(customRoot), hashId(f.projectId), hashId(next)),
    );
    expect(head(freshPath)).toBe(moved);
    expect(readdirSync(join(freshPath, "modules/outer"))).toEqual([]);
    // The first tree still reports the generation and the settings it was claimed with.
    const reopened = await f.inspect(first);
    expect(reopened.view).toMatchObject({
      availability: "usable",
      status: { generation: "1", branch: taskBranch, phase: { kind: "ready" } },
    });
    expect(reopened.detail.settings).toEqual({
      worktreeLocation: custom,
      worktreeBranchNaming: prefix("task").value,
      worktreeSubmodules: "topLevel",
    } as never);
    expect(f.claim(first).newWork).toEqual(frozen.newWork);
    expect(head(path)).toBe(original);
  }),
  deadline,
);
