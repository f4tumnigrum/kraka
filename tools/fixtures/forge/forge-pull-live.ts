import { Database } from "bun:sqlite";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page } from "playwright";
import * as v from "valibot";
import {
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  GitObjectIdSchema,
  P256PublicKeySchema,
  WorkspaceTargetSchema,
  type CommandReceipt,
  type RequestResult,
} from "@kraka/protocol";
import { githubConfigFile } from "@kraka/environment";
import { openAccessHost } from "@kraka/daemon/testing";
import { launchBrowser } from "../shared/browser-selection";
import {
  accepted,
  configureLocalOwner,
  productRoot,
  startFirstSendFixture,
} from "../common/first-send";
import { startForgeFixture } from "../shared/forge";
import { pullPeer, type FileScript, type PeerObjects } from "../shared/forge-pull-peer";
import { reviewPeer } from "../shared/forge-review-peer";
import { git, seedGit } from "../shared/seed-git";
import type { FixtureCredentials } from "../worktree/local-diff-browser";
import { withState, within } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import { dispatchObservationMs } from "../common/observation";

export const forgeHost = "one.example";
export const forgeAccount = { id: 10, login: "alice", credential: "synthetic-alice-private" };
export const otherUser = { id: 20, login: "bob" };
export const repository = { platform: "github", host: forgeHost, id: "101" } as const;
const address = `https://${forgeHost}/team/widget.git`;
const oid = (repo: string, ref: string) =>
  v.parse(GitObjectIdSchema, git(repo, "rev-parse", "--verify", ref));

/** Serves trees and blobs straight from a real repository, so every ID is one Git computed. */
function gitObjects(repo: string): PeerObjects {
  const run = (...args: string[]) =>
    Bun.spawnSync(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "ignore" });
  return {
    tree(sha) {
      const listed = run("ls-tree", "-l", "-z", sha);
      if (listed.exitCode !== 0) return null;
      return listed.stdout
        .toString()
        .split("\0")
        .filter(Boolean)
        .map((line) => {
          const [meta = "", path = ""] = line.split("\t");
          const [mode = "", type = "", object = "", size = "-"] = meta.split(/ +/);
          return { path, mode, type, sha: object, ...(size === "-" ? {} : { size: Number(size) }) };
        });
    },
    blob(sha) {
      const found = run("cat-file", "blob", sha);
      return found.exitCode === 0 ? Buffer.from(found.stdout) : null;
    },
  };
}
/** The files a pull request page lists for `base...head`, with the hunks Git prints for each. */
export function diffFiles(repo: string, base: string, head: string): FileScript[] {
  const names = git(repo, "diff", "--name-status", "-M", "-z", `${base}...${head}`).split("\0");
  const files: FileScript[] = [];
  for (let at = 0; at < names.length - 1; ) {
    const status = names[at++] ?? "";
    const from = names[at++] ?? "";
    const to = status.startsWith("R") ? (names[at++] ?? "") : from;
    const text = git(repo, "diff", "-M", `${base}...${head}`, "--", from, to);
    const hunks = text.slice(Math.max(0, text.indexOf("\n@@") + 1));
    const patch = text.includes("\n@@") ? hunks : null;
    const count = (sign: string) =>
      (patch ?? "").split("\n").filter((line) => line.startsWith(sign)).length;
    files.push({
      filename: to,
      status:
        status === "A"
          ? "added"
          : status === "D"
            ? "removed"
            : status.startsWith("R")
              ? "renamed"
              : "modified",
      additions: count("+"),
      deletions: count("-"),
      patch,
      ...(to === from ? {} : { previous_filename: from }),
    });
  }
  return files;
}

type BrowserAPI = typeof globalThis & {
  S15Client: { connect(input: FixtureCredentials): Promise<SignedClient> };
};
type SignedClient = {
  request(method: string, payload: unknown, commandId?: string): Promise<CommandReceipt>;
};
/** A page served by the daemon signs every request in the browser with its own device key. */
async function browserClient(
  page: Page,
  credentials: FixtureCredentials,
  diagnostics: () => string,
) {
  const url = new URL("/s15", credentials.url);
  url.protocol = "http:";
  await page.goto(url.href);
  const client = await page.evaluateHandle(
    (input) => (globalThis as BrowserAPI).S15Client.connect(input),
    credentials,
  );
  /** The receipt as the browser received it, refusals included. */
  const receipt = (method: string, payload: unknown, commandId: string = crypto.randomUUID()) =>
    within(
      client.evaluate((c, r) => c.request(r.method, r.payload, r.commandId), {
        method,
        payload,
        commandId,
      }),
      30000,
      "Signed receipt for " + method,
    ).catch((error) => {
      throw Error(`${method} was not answered. Daemon stderr:\n${diagnostics()}`, {
        cause: error,
      });
    });
  const request = async <K extends RequestResult["kind"]>(
    method: string,
    payload: unknown,
    kind: K,
    commandId?: string,
  ) => accepted(await receipt(method, payload, commandId), kind);
  return { page, client, request, receipt };
}

async function open(dir: string, entry = "tools/fixtures/worktree/local-diff-browser.ts") {
  const project = seedGit(dir);
  const parent = dirname(project.path);
  const remote = join(parent, "remote.git"),
    author = join(parent, "author");
  for (const [key, value] of [
    ["core.autocrlf", "false"],
    ["core.eol", "lf"],
  ] as const)
    git(project.path, "config", key, value);
  git(parent, "init", "--bare", "-b", "main", remote);
  git(project.path, "push", remote, "main");
  git(parent, "clone", remote, author);
  for (const [key, value] of [
    ["core.autocrlf", "false"],
    ["core.eol", "lf"],
    ["user.name", "Fixture"],
    ["user.email", "fixture@example.invalid"],
  ] as const)
    git(author, "config", key, value);
  // The project names the hosted repository. Git reaches the local bare repository in its place.
  git(project.path, "remote", "add", "origin", address);
  git(project.path, "config", `url.${remote.replaceAll("\\", "/")}.insteadOf`, address);
  console.log("Pull request fixture", project.version);

  const state = join(dir, "state");
  const peer = pullPeer({
    owner: "team",
    name: "widget",
    id: Number(repository.id),
    objects: gitObjects(author),
    pageSize: { files: 3, replies: 2 },
  });
  // Review writes change the same scripts the reads answer from.
  const review = reviewPeer(peer, { owner: "team", name: "widget", account: forgeAccount });
  const forge = await startForgeFixture({
    root: dir,
    accounts: { [forgeHost]: forgeAccount },
    routes: (call, body) => review.routes(call, body),
  });
  const closers: (() => Promise<unknown>)[] = [() => forge.close()];
  /** Held requests are released first, so the daemon can finish its reads before it is stopped. */
  async function close() {
    peer.drain();
    const errors: unknown[] = [];
    for (const closer of closers.splice(0).reverse()) await closer().catch((e) => errors.push(e));
    if (errors.length) throw new AggregateError(errors, "Pull request fixture cleanup failed");
  }
  try {
    // The product's private directory entry creates the state directory. On Windows it rejects
    // one that anything else made first, because that directory's owner is not this user.
    await configureLocalOwner(state);
    writeFileSync(join(state, githubConfigFile), JSON.stringify(forge.config));
    const built = await Bun.build({
      entrypoints: [join(productRoot, entry)],
      format: "iife",
      target: "browser",
      outdir: state,
      naming: "s15-client.js",
    });
    if (!built.success) throw Error(built.logs.join("\n"));
    const completed = new Journal<{ roundId: string; threadId: string }>();
    const daemon = await startFirstSendFixture({
      stateDir: state,
      projectDirectory: project.path,
      adapter: "replay",
      point: "local-diff",
      ipc(message) {
        const ended = v.safeParse(
          v.object({ event: v.literal("completed"), roundId: v.string(), threadId: v.string() }),
          message,
        );
        if (ended.success) completed.push(ended.output);
      },
    });
    closers.push(() => daemon.close());
    const access = await openAccessHost(state, {
      present: async () => true,
      approve: async () => true,
    });
    let credentials: FixtureCredentials;
    try {
      const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const privateKey = v.parse(
        v.object({
          kty: v.literal("EC"),
          crv: v.literal("P-256"),
          x: v.string(),
          y: v.string(),
          d: v.string(),
        }),
        keys.privateKey.export({ format: "jwk" }),
      );
      const deviceId = v.parse(DeviceIdSchema, "pull-browser-device"),
        keyId = v.parse(DeviceKeyIdSchema, "pull-browser-key");
      const point = Buffer.concat([
        Buffer.from([4]),
        Buffer.from(privateKey.x, "base64url"),
        Buffer.from(privateKey.y, "base64url"),
      ]);
      await access.trusted.confirm({
        kind: "bootstrap",
        environment: access.identity,
        deviceId,
        keyId,
        publicKey: v.parse(P256PublicKeySchema, point.toString("base64url")),
      });
      const device = access.store.device(deviceId);
      if (!device) throw Error("Browser device registration failed");
      credentials = {
        identity: access.identity,
        principal: device.principal,
        signer: { kind: "device", deviceId, keyId },
        url: daemon.instance.endpoint,
        privateKey,
      };
    } finally {
      access.close();
    }
    const browser = await launchBrowser();
    closers.push(() => browser.close());
    /** Another browser context of the same owner, with its own storage and its own connection. */
    async function device() {
      const context = await browser.newContext();
      closers.push(() => context.close());
      return browserClient(await context.newPage(), credentials, () => daemon.stderrTail());
    }
    /** Loads the page again in the same context and connects anew. Its storage is kept. */
    const reopen = (page: Page) => browserClient(page, credentials, () => daemon.stderrTail());
    const first = await device();
    const { request } = first;
    const root = daemon.project.root;
    if (!root) throw Error("Missing registered checkout");
    return {
      dir,
      state,
      peer,
      review,
      forge,
      daemon,
      request,
      first,
      device,
      reopen,
      credentials,
      diagnostics: () => daemon.stderrTail(),
      projectId: daemon.project.id,
      principalId: credentials.principal.id,
      project: project.path,
      author,
      remote,
      base: oid(author, "HEAD"),
      oid,
      /** Commits the given files on top of `parent` and publishes the commit as the pull request's ref. */
      push(number: number, parent: string, files: Record<string, string | null>, message: string) {
        git(author, "checkout", "--quiet", "--detach", parent);
        for (const [path, text] of Object.entries(files)) {
          if (text === null) git(author, "rm", "--quiet", path);
          else {
            mkdirSync(dirname(join(author, path)), { recursive: true });
            writeFileSync(join(author, path), text);
            git(author, "add", "--", path);
          }
        }
        git(author, "commit", "--quiet", "-m", message);
        git(author, "push", "--quiet", "--force", "origin", `HEAD:refs/pull/${number}/head`);
        return oid(author, "HEAD");
      },
      /** Starts a thread on the project checkout and waits for its first round to end. */
      async thread() {
        const turn = accepted(
          (await daemon.client.send("thread.start", daemon.payload)).receipt,
          "threadStarted",
        );
        await completed.until(
          (ended) => ended.roundId === turn.roundId && ended.threadId === turn.threadId,
          0,
          dispatchObservationMs,
        );
        return v.parse(WorkspaceTargetSchema.options[1], {
          kind: "thread",
          threadId: turn.threadId,
          directoryId: root.directoryId,
          generation: root.generation,
        });
      },
      /** Writes one stored mark row the way an earlier database could hold it. */
      storeMark(path: string, head: string, data: string) {
        const db = new Database(join(state, "environment.sqlite"), { strict: true });
        try {
          db.run("PRAGMA busy_timeout=5000");
          db.query(
            "INSERT INTO forge_file_marks(owner,account,host,repository,pull,path,head,data) VALUES(?,?,?,?,?,?,?,?)",
          ).run(
            credentials.principal.id,
            String(forgeAccount.id),
            forgeHost,
            repository.id,
            7,
            path,
            head,
            data,
          );
        } finally {
          db.close(true);
        }
      },
      storedMarks() {
        const db = new Database(join(state, "environment.sqlite"), {
          readonly: true,
          strict: true,
        });
        try {
          return db
            .query<{ path: string; head: string; data: string }, []>(
              "SELECT path,head,data FROM forge_file_marks ORDER BY path,head",
            )
            .all();
        } finally {
          db.close(true);
        }
      },
      command: () => v.parse(CommandIdSchema, crypto.randomUUID()),
      close,
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
export type PullScenario = Awaited<ReturnType<typeof open>>;
/** Drains the peer and closes the browser, the daemon and the HTTPS peer before the case root is removed. */
export function pullScenario(run: (f: PullScenario) => Promise<void>, entry?: string) {
  return withState(async (dir) => {
    const f = await open(dir, entry);
    try {
      await run(f);
    } finally {
      await f.close();
    }
  });
}
