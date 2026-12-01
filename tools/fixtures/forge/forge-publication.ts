import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";
import {
  ForgeRepositorySchema,
  type CommandId,
  type CommandReceipt,
  type ForgeProgress,
  type ForgePublish,
  type ForgePull,
  type ProjectId,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import {
  githubConfigFile,
  readPullThreadLinks,
  readThread,
  readThreadPullLinks,
} from "@kraka/environment";
import { fixtureGit, toolScenario, type ToolScenario } from "../executor/executor-tools-scenario";
import type { ToolWriterName } from "../executor/tool-writer-scenarios";
import { accepted } from "../common/writer-fixture";
import { startForgeFixture, type FixtureAccount } from "../shared/forge";
import { withState } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import { commandId as command } from "../shared/command-id";

export const forgeHost = "one.example";
export const repository = v.parse(ForgeRepositorySchema, {
  platform: "github",
  host: forgeHost,
  id: "101",
});
/** Long enough for a full publication on the slowest CI host. */
const waitMs = 120_000;
type Pull = {
  number: number;
  state: "open" | "closed";
  title: string;
  body: string;
  head: string;
  /** Null follows the branch on the bare remote. */
  sha: string | null;
  base: string;
};
const posix = (path: string) => path.replaceAll("\\", "/");
/** The reply is cut off after its first byte. The caller cannot tell whether its write was applied. */
function dropped() {
  return new Response("{", { headers: { "content-type": "application/json" } });
}

type Routes = Parameters<typeof startForgeFixture>[0]["routes"];
async function startPeer(root: string, extra?: Routes) {
  const peer = {
    bare: "",
    pulls: [] as Pull[],
    /** Numbers GitHub holds but no listing shows yet. */
    hidden: new Set<number>(),
    nextNumber: 42,
    pageSize: 100,
    dropCreate: false,
    /** Drops the reply to the next PATCH, then answers 503 to this many reads of that pull request. */
    dropEdit: null as { failReads: number } | null,
    failReads: 0,
    patches: [] as unknown[],
  };
  const ref = (name: string) => {
    const read = Bun.spawnSync(
      ["git", "--git-dir", peer.bare, "rev-parse", "--verify", "--quiet", "refs/heads/" + name],
      { stdout: "pipe", stderr: "ignore" },
    );
    return read.exitCode === 0 ? read.stdout.toString().trim() : null;
  };
  let answer = Promise.withResolvers<void>();
  const repo = { id: 101, full_name: "team/widget" };
  const row = (pull: Pull) => ({
    number: pull.number,
    state: pull.state,
    merged_at: null,
    title: pull.title,
    body: pull.body,
    html_url: `https://${forgeHost}/team/widget/pull/${pull.number}`,
    head: { ref: pull.head, sha: pull.sha ?? ref(pull.head) ?? "0".repeat(40), repo },
    base: { ref: pull.base, repo },
    user: { id: 10 },
  });
  /** The login gh hands out for the host. A case may replace it to act as another account. */
  const accounts: Record<string, FixtureAccount> = {
    [forgeHost]: { id: 10, login: "alice", credential: "synthetic-publish-private" },
  };
  const fixture = await startForgeFixture({
    root,
    accounts,
    async routes(call, requestBody) {
      // The ledger already holds this call. Wake anyone waiting for it.
      const waiting = answer;
      answer = Promise.withResolvers<void>();
      waiting.resolve();
      const other = await extra?.(call, requestBody);
      if (other) return other;
      const url = new URL(call.path, "https://peer.invalid");
      if (url.pathname === "/repos/team/widget") return Response.json({ id: repo.id });
      const prefix = "/repositories/" + repo.id;
      if (!url.pathname.startsWith(prefix)) return undefined;
      const rest = url.pathname.slice(prefix.length);
      if (rest === "")
        return Response.json({ ...repo, owner: { login: "team" }, permissions: { push: true } });
      if (rest.startsWith("/git/ref/heads/")) {
        const sha = ref(decodeURI(rest.slice("/git/ref/heads/".length)));
        return sha ? Response.json({ object: { sha } }) : new Response(null, { status: 404 });
      }
      if (rest === "/pulls" && call.method === "GET") {
        const state = url.searchParams.get("state");
        const listed = peer.pulls.filter(
          (pull) =>
            !peer.hidden.has(pull.number) &&
            (state === "all" || pull.state === "open") &&
            "team:" + pull.head === url.searchParams.get("head") &&
            pull.base === url.searchParams.get("base"),
        );
        const page = Number(url.searchParams.get("page") ?? "1");
        const from = (page - 1) * peer.pageSize;
        const headers = new Headers();
        if (from + peer.pageSize < listed.length) {
          const next = new URL(call.path, fixture.origins.get(forgeHost));
          next.searchParams.set("page", String(page + 1));
          headers.set("link", `<${next.href}>; rel="next"`);
        }
        return Response.json(listed.slice(from, from + peer.pageSize).map(row), { headers });
      }
      if (rest === "/pulls" && call.method === "POST") {
        const input = v.parse(
          v.object({ title: v.string(), head: v.string(), base: v.string(), body: v.string() }),
          requestBody,
        );
        const pull: Pull = {
          number: peer.nextNumber++,
          state: "open",
          title: input.title,
          body: input.body,
          head: input.head,
          sha: ref(input.head),
          base: input.base,
        };
        peer.pulls.push(pull);
        if (!peer.dropCreate) return Response.json(row(pull), { status: 201 });
        peer.hidden.add(pull.number);
        return dropped();
      }
      const commits = /^\/pulls\/(\d+)\/commits$/.exec(rest);
      const one = /^\/pulls\/(\d+)$/.exec(rest);
      const pull = peer.pulls.find((item) => item.number === Number((commits ?? one)?.[1]));
      if (!pull) return undefined;
      if (commits) return Response.json([{ sha: row(pull).head.sha }]);
      if (call.method === "PATCH") {
        const patch = v.parse(
          v.object({ title: v.optional(v.string()), body: v.optional(v.string()) }),
          requestBody,
        );
        peer.patches.push(requestBody);
        if (patch.title !== undefined) pull.title = patch.title;
        if (patch.body !== undefined) pull.body = patch.body;
        if (!peer.dropEdit) return Response.json(row(pull));
        peer.failReads = peer.dropEdit.failReads;
        peer.dropEdit = null;
        return dropped();
      }
      if (peer.failReads > 0) {
        peer.failReads--;
        return new Response(null, { status: 503 });
      }
      return Response.json(row(pull));
    },
  });
  const calls = (method: string, path: RegExp) =>
    fixture.ledger.filter(
      (call) => call.kind === "api" && call.method === method && path.test(call.path),
    ).length;
  return {
    ...fixture,
    accounts,
    peer,
    calls,
    posts: () => calls("POST", /\/pulls$/),
    /** Resolves once the peer has answered this many matching requests. */
    async answered(method: string, path: RegExp, count: number) {
      const deadline = performance.now() + waitMs;
      while (calls(method, path) < count) {
        if (performance.now() > deadline) throw Error(`The peer never saw ${method} ${path}`);
        await answer.promise;
      }
    },
  };
}

async function open(tool: ToolScenario, github: Awaited<ReturnType<typeof startPeer>>) {
  const root = dirname(tool.cwd);
  const bare = join(root, "remote.git");
  const shim = join(root, "ssh-shim.sh");
  const { peer } = github;
  peer.bare = bare;
  fixtureGit(root, "init", "--bare", bare);
  // Git reaches the GitHub-style remote through this command, which serves the local bare repository.
  writeFileSync(
    shim,
    `#!/bin/sh\ncase "$2" in\n  "git-upload-pack "*) exec git upload-pack '${posix(bare)}' ;;\n  "git-receive-pack "*) exec git receive-pack '${posix(bare)}' ;;\nesac\nexit 1\n`,
  );
  chmodSync(shim, 0o755);
  for (const [key, value] of [
    ["core.sshCommand", `sh '${posix(shim)}'`],
    ["ssh.variant", "simple"],
    ["core.autocrlf", "false"],
    ["core.eol", "lf"],
    ["user.name", "S39 live fixture"],
    ["user.email", "s39-live@example.invalid"],
  ] as const)
    fixtureGit(tool.cwd, "config", key, value);
  fixtureGit(tool.cwd, "remote", "add", "origin", `git@${forgeHost}:team/widget.git`);
  fixtureGit(tool.cwd, "push", "origin", "main");
  fixtureGit(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const hook = (name: string, body: string) => {
    const path = join(bare, "hooks", name);
    writeFileSync(path, "#!/bin/sh\n" + body);
    chmodSync(path, 0o755);
  };
  hook("post-receive", 'while read old new ref; do echo "$old $new $ref" >> accepted.log; done\n');
  writeFileSync(join(tool.host, githubConfigFile), JSON.stringify(github.config));

  return {
    tool,
    github,
    peer,
    bare,
    /** Ref updates the bare remote accepted, as its hook recorded them. */
    acceptedUpdates() {
      const log = join(bare, "accepted.log");
      return existsSync(log)
        ? readFileSync(log, "utf8")
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => {
              const [old, tip, ref] = line.split(" ");
              return { old, tip, ref };
            })
        : [];
    },
    refusePushes(branch: string) {
      hook(
        "pre-receive",
        `while read old new ref; do\n  if [ "$ref" = "refs/heads/${branch}" ]; then echo "fixture refuses the ref" >&2; exit 1; fi\ndone\nexit 0\n`,
      );
    },
    remoteTip(branch: string) {
      const read = Bun.spawnSync(
        ["git", "--git-dir", bare, "rev-parse", "--verify", "--quiet", "refs/heads/" + branch],
        { stdout: "pipe", stderr: "ignore" },
      );
      return read.exitCode === 0 ? read.stdout.toString().trim() : null;
    },
    /** A thread on its own managed checkout. */
    async checkout(text: string) {
      const started = await tool.start(text, true);
      const seen = accepted(
        await tool.callTool(started.attemptId, "inspectCheckout", { threadId: started.threadId }),
        "checkoutObserved",
      ).checkout;
      if (seen.kind !== "available") throw Error("Managed checkout was not available");
      const thread = tool.read((db) => readThread(db, started.threadId));
      const worktreeId = thread?.worktreeId;
      if (!thread || !worktreeId) throw Error("Thread has no managed worktree");
      const branch = fixtureGit(seen.path, "symbolic-ref", "--short", "HEAD");
      const publish = (
        intent: Partial<Pick<ForgePublish, "createBranch" | "commit" | "push" | "pullRequest">> & {
          source?: string;
        },
      ): ForgePublish => ({
        threadId: started.threadId,
        projectId: thread.projectId,
        worktreeId,
        source: { repository, name: intent.source ?? branch },
        target: { repository, name: "main" },
        createBranch: intent.createBranch ?? false,
        commit: intent.commit ?? null,
        push: intent.push ?? false,
        pullRequest: intent.pullRequest ?? null,
      });
      return {
        ...started,
        projectId: thread.projectId,
        worktreeId,
        path: seen.path,
        branch,
        base: fixtureGit(seen.path, "rev-parse", "HEAD"),
        publish,
        git: (...args: string[]) => fixtureGit(seen.path, ...args),
      };
    },
    /** A signed thread connection with the thread's subscription already installed. */
    async device(threadId: ThreadId, which: "owner" | "mobile" = "owner") {
      const states = new Journal<ForgeProgress>();
      const last = new Map<string, string>();
      let cache: { read(): { scopes: Record<string, { publications?: object }> } } | undefined;
      const scan = () => {
        for (const scope of Object.values(cache?.read().scopes ?? {}))
          for (const progress of Object.values(scope.publications ?? {}) as ForgeProgress[]) {
            const text = JSON.stringify(progress);
            if (last.get(progress.commandId) === text) continue;
            last.set(progress.commandId, text);
            states.push(progress);
          }
      };
      const socket = await tool.device(which, threadId, 1, { installed: scan });
      cache = socket.cache;
      scan();
      const rpc = (
        method: SignedRequest["method"],
        payload: unknown,
        commandId: CommandId = command(),
      ): Promise<CommandReceipt> => socket.client.rpc(method, payload, commandId);
      return {
        states,
        rpc,
        close: socket.close,
        /** Waits for an installed progress of this operation that satisfies the predicate. */
        progress(operation: CommandId, matches: (progress: ForgeProgress) => boolean, since = 0) {
          return states
            .until((item) => item.commandId === operation && matches(item), since, waitMs)
            .catch((cause) => {
              // Every state this device's own subscription installed for the operation, in order.
              const installed = states.items
                .filter((item) => item.commandId === operation)
                .map((item) =>
                  Object.entries(item.steps)
                    .map(([step, state]) => `${step}=${state.kind}`)
                    .join(" "),
                );
              const stalled = tool.log.items
                .filter((item) => item.event === "forgeStalled" && item.id === operation)
                .map((item) => `${item.text}:${item.reason}`);
              throw Error(
                `No matching installed progress. This device installed ${installed.length} states: [${installed.join("] [")}]; stalled ${stalled.join(", ")}`,
                { cause },
              );
            });
        },
        async operation(operationId: CommandId) {
          return accepted(await rpc("forge.operation", { threadId, operationId }), "forgeOperation")
            .operation;
        },
      };
    },
    /** A committed step transition the daemon signalled for this operation. */
    signal(operation: CommandId, step: string, kind: string, since = 0) {
      return tool.log
        .until(
          (item) =>
            item.event === "forge" &&
            item.id === operation &&
            item.text === step &&
            item.kind === kind,
          since,
          waitMs,
        )
        .catch((cause) => {
          const seen = tool.log.items
            .filter((item) => item.event.startsWith("forge") && item.id === operation)
            .map((item) => `${item.event}:${item.text}:${item.kind}`);
          throw Error(`No ${step} ${kind} signal; saw ${seen.join(", ")}`, { cause });
        });
    },
    held(operation: CommandId, step: string, since = 0) {
      return tool.log.until(
        (item) => item.event === "forgeHeld" && item.id === operation && item.text === step,
        since,
        waitMs,
      );
    },
    /** Gives the second device one more right on the project. */
    async grantMobile(projectId: ProjectId, permission: "workspace.change") {
      const mobile = tool.pairing.clients[0];
      if (!mobile) throw Error("Missing second device");
      const granted = await tool.pairing.owner.request({
        commandId: command(),
        method: "access.grant",
        payload: {
          target: { kind: "project", projectId },
          principalId: mobile.principal.id,
          permission,
          inheritance: "children",
          modeCeiling: "ask",
        },
      });
      if (granted.kind !== "accepted") throw Error("Could not grant the second device");
    },
    links: (threadId: ThreadId) => tool.read((db) => readThreadPullLinks(db, threadId)),
    pullThreads: (pull: ForgePull) => tool.read((db) => readPullThreadLinks(db, pull)),
  };
}
export type PublicationScenario = Awaited<ReturnType<typeof open>>;
export const settled = (progress: ForgeProgress) =>
  Object.values(progress.steps).every((step) => step.kind === "done" || step.kind === "skipped");
/** A fresh state directory, project, bare remote and HTTPS peer for one case. */
export async function publicationScenario(
  run: (f: PublicationScenario) => Promise<void>,
  options: { routes?: Routes; writer?: ToolWriterName } = {},
) {
  await withState(async (peerRoot) => {
    const github = await startPeer(peerRoot, options.routes);
    try {
      await toolScenario(
        async (tool) => run(await open(tool, github)),
        "",
        options.writer ?? "forge-publication",
      );
    } finally {
      await github.close();
    }
  });
}
