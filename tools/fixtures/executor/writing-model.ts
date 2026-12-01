import { join } from "node:path";
import { realpath, writeFile } from "node:fs/promises";
import * as v from "valibot";
import { InstancePublicationSchema, confirmWriter, writingPrompt } from "@kraka/environment";
import {
  CommandReceiptSchema,
  ProjectIdSchema,
  WRITING_MODEL_SETTINGS,
  type CommandId,
  type CommandReceipt,
  type ObjectVersion,
  type ThreadId,
  type WritingTarget,
  type WritingTask,
} from "@kraka/protocol";
import { SqliteThreadCache } from "@kraka/cli-client";
import { accepted } from "../common/writer-fixture";
import { configureLocalOwner } from "../common/local-owner";
import { git, seedGit } from "../shared/seed-git";
import { startPairedProject } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { terminate, within, withState } from "../shared/replay-process";
import { sampleRequest } from "../replay/replay-launch";
import { Journal } from "../shared/journal";
import { connectReplica } from "../common/thread-resume";
import { writingPeer, writtenBy, type WritingCall } from "./writing-peer";

const notice = v.looseObject({
  event: v.string(),
  id: v.optional(v.string()),
  attempt: v.optional(v.string()),
  result: v.optional(v.unknown()),
  reason: v.optional(v.string()),
  publication: v.optional(InstancePublicationSchema),
  projectId: v.optional(ProjectIdSchema),
});
const option = {
  effort: { kind: "enum" as const, values: ["low", "high"] },
  stream: { kind: "boolean" as const },
};
const model = (id: string, isDefault = false, unavailableReason?: string) => ({
  id,
  slug: id.toLowerCase(),
  displayName: `Fixture ${id}`,
  isDefault,
  options: option,
  ...(unavailableReason === undefined ? {} : { unavailableReason }),
});
/** Two instances. The local one carries two writing models beside the model its coding thread uses. */
export const writingCatalogs = {
  local: [
    model("model-a", true),
    model("title-small"),
    model("commit-large"),
    model("retired", false, "Retired by the provider"),
  ],
  hosted: [model("model-a", true), model("prose"), model("speech")],
};
export const writingRoutes = {
  threadTitle: { instanceId: "local", modelId: "title-small", options: { effort: "low" } },
  commitMessage: {
    instanceId: "local",
    modelId: "commit-large",
    options: { effort: "high", stream: false },
  },
  pullRequestText: { instanceId: "hosted", modelId: "prose", options: {} },
  transcriptCleanup: { instanceId: "hosted", modelId: "speech", options: { stream: true } },
} as const satisfies Record<WritingTask, unknown>;

async function create(dir: string) {
  const cleanup: (() => unknown)[] = [];
  const caches: SqliteThreadCache[] = [];
  const peer = writingPeer(writingCatalogs);
  cleanup.push(() => peer.close());
  async function close() {
    const errors: unknown[] = [];
    for (const dispose of cleanup.splice(0).reverse())
      try {
        await dispose();
      } catch (error) {
        errors.push(error);
      }
    for (const cache of caches.splice(0))
      try {
        cache.close();
      } catch (error) {
        errors.push(error);
      }
    if (errors.length) throw new AggregateError(errors, "Writing fixture shutdown failed");
  }
  try {
    // A checkout with a published commit and an unpublished change for the draft purposes to describe.
    const repo = seedGit(dir, "project");
    git(repo.path, "config", "core.autocrlf", "false");
    const remote = join(await realpath(dir), "remote.git");
    git(dir, "init", "--bare", "-b", "main", remote);
    git(repo.path, "remote", "add", "origin", remote);
    git(repo.path, "push", "origin", "main");
    await writeFile(join(repo.path, "version.txt"), "second\n");
    const refs = () => ({
      head: git(repo.path, "rev-parse", "HEAD"),
      local: git(repo.path, "for-each-ref", "--format=%(refname) %(objectname)"),
      remote: git(remote, "for-each-ref", "--format=%(refname) %(objectname)"),
      status: git(repo.path, "status", "--porcelain=v1"),
      platformWrites: peer.platformWrites(),
    });
    const pair = await startPairedProject({
      stateDir: dir,
      projectId: "initial-project",
      requests: [],
    });
    cleanup.push(() => pair.close());
    const state = await realpath(join(pair.stateDir, "host"));
    await configureLocalOwner(state);
    const events = new Journal<v.InferOutput<typeof notice>>();
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "writing-daemon.ts"),
        state,
        repo.path,
        pair.owner.principal.id,
      ],
      {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
        ipc(raw: unknown) {
          events.push(v.parse(notice, raw));
        },
      },
    );
    const stderr = new Response(child.stderr).text();
    async function control(action: string, fields: object = {}) {
      const id = crypto.randomUUID();
      child.send({ id, action, ...fields });
      const reply = await events.until(
        (e) => (e.event === "ack" || e.event === "error") && e.id === id,
        0,
        15000,
        `the writer's reply to ${action}`,
      );
      if (reply.event === "error") throw Error(reply.reason ?? "Writer fixture failed");
      return reply.result;
    }
    cleanup.push(async () => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          await control("close");
          await within(child.exited, 15000, "Writer exit");
        }
      } finally {
        await terminate(child);
      }
      if (child.exitCode !== 0) throw Error("Writer exited abnormally: " + (await stderr));
    });
    const ready = await Promise.race([
      events.until((e) => e.event === "ready", 0, 30000, "the writer's endpoint"),
      child.exited.then(async () => {
        throw Error("Writer fixture exited: " + (await stderr));
      }),
    ]);
    const { publication, projectId } = ready;
    if (!publication || !projectId) throw Error("Missing writer endpoint");
    if (
      (await confirmWriter(state, performance.now() + 5000))?.instanceId !== publication.instanceId
    )
      throw Error("Another writer owns the fixture state");
    let connections = 0;
    async function connect() {
      const device = pair.owner;
      const cache = new SqliteThreadCache(
        join(dir, `cache-${++connections}.sqlite`),
        device.principal.id,
      );
      caches.push(cache);
      const session = await connectReplica(
        publication?.endpoint ?? "",
        pair.identity,
        device,
        cache,
      );
      const end = () => session.close();
      cleanup.push(end);
      return { rpc: session.client.rpc.bind(session.client), close: end };
    }
    const client = await connect();
    const environmentId = pair.identity.id;
    async function configure(instanceId: keyof typeof writingCatalogs) {
      accepted(
        await client.rpc("executor.configure", {
          expectedVersion: null,
          registration: {
            family: "replay",
            instanceId,
            displayName: instanceId,
            enabled: true,
            driver: {
              executable: null,
              endpoint: peer.url,
              configurationRoot: null,
              historyRoot: null,
              variables: {},
            },
            credential: null,
            model: { id: "model-a", options: {} },
            permission: { ceiling: "ask", selected: "ask" },
          },
        }),
        "executorConfigured",
      );
      return refresh(instanceId);
    }
    async function refresh(instanceId: string) {
      return accepted(
        await client.rpc("executor.refresh", { instanceId, projectId, force: true }),
        "executorRefreshed",
      );
    }
    async function select(
      task: WritingTask,
      selection: { instanceId: string; modelId: string; options: Record<string, unknown> } | null,
      layer: "environment" | "project" = "project",
    ) {
      const address = {
        field: WRITING_MODEL_SETTINGS[task],
        target:
          layer === "project"
            ? { kind: layer, environmentId, projectId }
            : { kind: layer, environmentId },
        checkout: null,
      };
      const before = accepted(await client.rpc("settings.read", address), "settingRead");
      return accepted(
        await client.rpc("settings.write", {
          ...address,
          baseVersion: before.readback.fieldVersion,
          change: { kind: "set", value: selection },
        }),
        "settingSaved",
      );
    }
    type Request = {
      task: WritingTask;
      target: WritingTarget;
      text: string;
      sourceVersion: string;
      destinationVersion: string;
    };
    const payload = (r: Request) => ({
      target: r.target,
      task: r.task,
      source: { text: r.text, version: r.sourceVersion },
      destinationVersion: r.destinationVersion,
    });
    const conversationSchema = v.object({
      thread: v.object({ title: v.string(), version: v.string() }),
      binding: v.nullable(v.unknown()),
      bindings: v.array(v.unknown()),
      attempts: v.array(v.unknown()),
      deliveries: v.array(v.unknown()),
    });
    return {
      peer,
      projectId,
      repo,
      refs,
      configure,
      refresh,
      select,
      connect,
      close,
      project: { kind: "project", projectId } as const satisfies WritingTarget,
      diff: () => git(repo.path, "diff"),
      async generate(request: Request, id: CommandId = commandId()): Promise<CommandReceipt> {
        return v.parse(
          CommandReceiptSchema,
          await client.rpc("writing.generate", payload(request), id),
        );
      },
      payload,
      /** What the peer must have received for a request, and the text it answered with. */
      expected(
        request: Request,
        route: { instanceId: string; modelId: string; options: Record<string, unknown> },
      ) {
        const call = {
          instance: route.instanceId,
          task: request.task,
          model: { id: route.modelId, options: route.options },
          prompt: writingPrompt(request.task, request.text),
        };
        return { call, text: writtenBy(call) };
      },
      calls: (task: WritingTask): Omit<WritingCall, "deliveryId">[] =>
        peer.ledger.items
          .filter((call) => call.task === task)
          .map(({ deliveryId, ...call }) => call),
      /** A coding thread on the local instance, left with its first attempt at work. */
      async startThread() {
        const since = events.items.length;
        const started = accepted(
          await client.rpc("thread.start", {
            projectId,
            instanceId: "local",
            worktreeId: null,
            content: sampleRequest.input,
          }),
          "threadStarted",
        );
        await events.until(
          (e) => e.event === "start" && e.attempt === started.attemptId,
          since,
          30000,
          "the coding attempt to receive its input",
        );
        return started;
      },
      async conversation(threadId: ThreadId) {
        return v.parse(conversationSchema, await control("conversation", { threadId }));
      },
      draft: (target: WritingTarget, task: WritingTask) => control("draft", { target, task }),
      async rename(threadId: ThreadId, title: string) {
        return accepted(await client.rpc("thread.rename", { threadId, title }), "threadRenamed");
      },
      version: (value: string) => value as ObjectVersion,
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
export type WritingFixture = Awaited<ReturnType<typeof create>>;
export async function writingCase(run: (f: WritingFixture) => Promise<void>) {
  await withState(async (dir) => {
    const fixture = await create(dir);
    try {
      await run(fixture);
    } finally {
      await fixture.close();
    }
  });
}
