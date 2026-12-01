import { realpathSync } from "node:fs";
import { copyFile, cp, mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  ExecutorInstanceIdSchema,
  RouteIdSchema,
  canonicalJson,
  type PrincipalId,
  type ProjectId,
  type ThreadId,
} from "@kraka/protocol";
import * as v from "valibot";
import { openDeviceCredentials, SqliteThreadCache } from "@kraka/cli-client";
import { observeNativeThread, type InstalledThread } from "@kraka/client-runtime/native-thread";
import { buildPeer } from "../codex/codex-turn";
import { accepted } from "../common/writer-fixture";
import { repositoryRoot } from "../shared/repository";
import { handoffHost, type Site } from "./handoff-host";
import { hostRelease, installedDirectory } from "../common/installed";
import { approve, beginApplication, invite } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { installArtifact } from "../../release/package-release";

function git(cwd: string, ...args: string[]) {
  const program = Bun.which("git");
  if (!program) throw Error("Git is required");
  const run = Bun.spawnSync(
    // The comparison of directories and bytes must not depend on the host's line ending setting.
    [program, "-c", "core.autocrlf=false", ...args],
    {
      cwd,
      // The author settings live in this process only. The host's Git configuration is unchanged.
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Kraka fixture",
        GIT_AUTHOR_EMAIL: "fixture@kraka.invalid",
        GIT_COMMITTER_NAME: "Kraka fixture",
        GIT_COMMITTER_EMAIL: "fixture@kraka.invalid",
        GIT_CONFIG_NOSYSTEM: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30000,
    },
  );
  if (run.exitCode !== 0) throw Error(`git ${args.join(" ")} failed: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

/** `SEED` with one committed marker, and its two clones `A` and `B`, all in the case root. */
export async function seedClones(root: string) {
  await mkdir(root, { recursive: true });
  const version = git(root, "--version");
  git(root, "init", "-b", "main", "SEED");
  const seed = join(root, "SEED");
  git(seed, "config", "core.autocrlf", "false");
  await writeFile(join(seed, "marker.txt"), "seed marker\n");
  git(seed, "add", "marker.txt");
  git(seed, "commit", "-m", "Seed marker");
  git(root, "clone", "SEED", "A");
  git(root, "clone", "SEED", "B");
  // The environment registers a root by its native physical path, so the fixture names it the same way.
  const A = realpathSync.native(join(root, "A")),
    B = realpathSync.native(join(root, "B"));
  return {
    version,
    A,
    B,
    origin: (clone: string) => git(clone, "config", "--get", "remote.origin.url"),
    head: (clone: string) => git(clone, "rev-parse", "HEAD"),
  };
}

/**
 * The installed foreground daemon in clone A, with clone B registered as a second project and
 * one thread running in each. The executor is the controllable native peer of the handoff cases.
 */
export async function linkHost(dir: string, publicOrigin?: string) {
  const prefix = join(dir, "prefix");
  const artifact = await hostRelease(dir);
  const bin = await installArtifact(artifact, prefix);
  const clones = await seedClones(join(dir, "repos"));
  const installed = await installedDirectory(dir, bin);
  // The daemon registers the directory it starts in, so the first project is clone A.
  const site: Site = { ...installed, cwd: clones.A };
  const host = await handoffHost(site, dir, publicOrigin);
  try {
    const { owner } = host;
    const register = async (realPath: string) =>
      accepted(
        await owner.request({
          method: "project.register",
          commandId: commandId(),
          payload: { realPath },
        }),
        "projectRegistered",
      ).project;
    const projectA = await register(clones.A);
    if (projectA.id !== host.projectId) throw Error("The daemon's own project is not clone A");
    const projectB = await register(clones.B);
    // The same native peer serves a thread of B from B's own directory.
    const peer = await buildPeer(dir);
    const recordings = join(repositoryRoot, "fixtures/executors/codex");
    await copyFile(peer, join(clones.B, basename(peer)));
    await cp(recordings, clones.B, { recursive: true });
    await copyFile(join(recordings, "basic-turn.jsonl"), join(clones.B, "frames"));
    const instanceId = v.parse(ExecutorInstanceIdSchema, "peer");
    // The instance as the environment reports it for project B: ID, label and whether it is enabled.
    const instance = accepted(
      await owner.request({
        method: "executor.refresh",
        commandId: commandId(),
        payload: { projectId: projectB.id, instanceId },
      }),
      "executorRefreshed",
    );
    /** Run one piece of work on the owner's own verified session of a thread. */
    async function ownerThread<T>(
      threadId: ThreadId,
      work: (
        client: ReturnType<typeof observeNativeThread>,
        thread: Extract<InstalledThread["rows"][number], { objectType: "thread" }>["value"],
      ) => Promise<T>,
    ) {
      const environmentId = host.identity.id;
      const device = await openDeviceCredentials(join(site.client, "device.sqlite"));
      let cache: SqliteThreadCache | undefined;
      let client: ReturnType<typeof observeNativeThread> | undefined;
      try {
        const registration = device.load(environmentId);
        if (registration?.kind !== "registered") throw Error("The owner is not registered");
        cache = new SqliteThreadCache(
          join(dir, "owner-threads.sqlite"),
          canonicalJson([environmentId, registration.principal.id, threadId]),
        );
        const installed = Promise.withResolvers<InstalledThread>();
        client = observeNativeThread({
          registration,
          sign: device.sign,
          route: {
            id: v.parse(RouteIdSchema, environmentId + "-owner"),
            environmentId,
            kind: "local",
            endpoint: new URL(host.publication.endpoint.replace(/^ws/, "http")).origin,
            status: { kind: "untested" },
          },
          threadId,
          store: cache,
          installed: installed.resolve,
          failed: installed.reject,
        });
        const thread = (await installed.promise).rows.find(
          (row) => row.objectType === "thread" && row.value.id === threadId,
        );
        if (thread?.objectType !== "thread") throw Error("The thread is missing from its head");
        return await work(client, thread.value);
      } finally {
        client?.close();
        cache?.close();
        device.close();
      }
    }
    return {
      ...host,
      artifact,
      prefix,
      site,
      clones,
      projectA,
      projectB,
      instance,
      /** Start the second thread, in project B, and wait for its native turn. */
      async threadInB() {
        const since = host.events.items.length;
        const started = accepted(
          await owner.request({
            method: "thread.start",
            commandId: commandId(),
            payload: {
              projectId: projectB.id,
              worktreeId: null,
              content: { text: "resume", references: [], attachments: [] },
            },
          }),
          "threadStarted",
        );
        return { ...started, turn: await host.event("turn", since) };
      },
      /** Archive a thread as its owner. The summary is the row the environment committed. */
      archive: (threadId: ThreadId) =>
        ownerThread(threadId, async (client, thread) =>
          accepted(
            await client.rpc("thread.changeLifecycle", {
              threadId,
              baseVersion: thread.version,
              change: { kind: "archive" },
            }),
            "threadChanged",
          ),
        ),
      /**
       * Pair a desktop profile as its own device on one project, with the default rights there
       * and nothing at the environment.
       */
      async pairProfileOn(profileDir: string, projectId: ProjectId) {
        const device = await openDeviceCredentials(join(profileDir, "device.sqlite"));
        try {
          const application = await beginApplication(
            device,
            new URL(host.publication.endpoint.replace(/^ws/, "http")).origin,
            host.identity,
            projectId,
            await invite(owner, projectId),
            [...DEFAULT_DEVICE_PERMISSIONS],
          );
          try {
            await approve(owner, application.pending);
            application.socket.send(await application.proof());
            return application.finish(await application.socket.result());
          } finally {
            application.socket.close();
          }
        } finally {
          device.close();
        }
      },
      /** Let a device principal also read one more project and its threads. */
      async grantProjectView(principalId: PrincipalId, projectId: ProjectId) {
        accepted(
          await owner.request({
            method: "access.grant",
            commandId: commandId(),
            payload: {
              target: { kind: "project", projectId },
              principalId,
              permission: "thread.view",
              modeCeiling: "ask",
              inheritance: "children",
            },
          }),
          "accessChanged",
        );
      },
    };
  } catch (error) {
    await host.close();
    throw error;
  }
}
export type LinkHost = Awaited<ReturnType<typeof linkHost>>;
export type { ProjectId };
