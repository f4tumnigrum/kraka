import { generateKeyPairSync } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import * as v from "valibot";
import {
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  ThreadIdSchema,
  type CommandReceipt,
  type ForgeIssueKey,
  type ForgeRepository,
  type ProjectId,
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
import { issuePeer, type PeerRepository } from "../shared/forge-issue-peer";
import { git, seedGit } from "../shared/seed-git";
import type { FixtureCredentials } from "../worktree/local-diff-browser";
import { withState, within } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import { dispatchObservationMs } from "../common/observation";

export const forgeHost = "one.example";
export const forgeAccount = { id: 10, login: "alice", credential: "synthetic-alice-private" };
export const repository = (id: number): ForgeRepository => ({
  platform: "github",
  host: forgeHost,
  id: String(id),
});
export const issueKey = (id: number, number: number): ForgeIssueKey => ({
  repository: repository(id),
  number,
});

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
  seen: string[],
) {
  const url = new URL("/s15", credentials.url);
  url.protocol = "http:";
  await page.goto(url.href);
  const client = await page.evaluateHandle(
    (input) => (globalThis as BrowserAPI).S15Client.connect(input),
    credentials,
  );
  return async (method: string, payload: unknown, commandId: string = crypto.randomUUID()) => {
    const receipt = await within(
      client.evaluate((c, r) => c.request(r.method, r.payload, r.commandId), {
        method,
        payload,
        commandId,
      }),
      30000,
      "Signed receipt for " + method,
    ).catch((error) => {
      throw Error(`${method} was not answered. Daemon stderr:\n${diagnostics()}`, { cause: error });
    });
    seen.push(JSON.stringify(receipt));
    return receipt;
  };
}

/**
 * One environment with project A bound to the first repository and, unless `single`, project B bound
 * to the second. The HTTPS peer serves `repositories`, and a real browser page signs the requests.
 */
async function open(dir: string, repositories: PeerRepository[], single: boolean) {
  const [first, second] = repositories;
  if (!first || !second) throw Error("Expected two scripted repositories");
  const a = seedGit(dir, "a");
  const root = realpathSync.native(dir);
  const bound = (path: string, source: PeerRepository) => {
    git(path, "config", "core.autocrlf", "false");
    git(path, "remote", "add", "origin", `https://${forgeHost}/${source.owner}/${source.name}.git`);
  };
  bound(a.path, first);
  console.log("Issue fixture", a.version);
  const state = join(root, "state");

  let origin = "";
  const peer = issuePeer({ host: forgeHost, origin: () => origin, repositories });
  const forge = await startForgeFixture({
    root: dir,
    accounts: { [forgeHost]: forgeAccount },
    routes: (call, body) => peer.routes(call, body),
  });
  origin = forge.origins.get(forgeHost) ?? "";
  const receipts: string[] = [];
  const closers: (() => Promise<unknown>)[] = [() => forge.close()];
  let closed = false;
  /** The browser goes first and the peer last, so the daemon finishes its reads before it is stopped. */
  async function close() {
    if (closed) return;
    closed = true;
    const errors: unknown[] = [];
    for (const closer of closers.splice(0).reverse()) await closer().catch((e) => errors.push(e));
    if (errors.length) throw new AggregateError(errors, "Issue fixture cleanup failed");
  }
  // A failure while the scenario is being set up names the step it was on.
  let stage = "creating the private state directory";
  try {
    // The product's private directory entry creates the state directory. On Windows it rejects
    // one that anything else made first, because that directory's owner is not this user.
    await configureLocalOwner(state);
    stage = "writing the GitHub host configuration and the browser bundle";
    writeFileSync(join(state, githubConfigFile), JSON.stringify(forge.config));
    const built = await Bun.build({
      entrypoints: [join(productRoot, "tools/fixtures/worktree/local-diff-browser.ts")],
      format: "iife",
      target: "browser",
      outdir: state,
      naming: "s15-client.js",
    });
    if (!built.success) throw Error(built.logs.join("\n"));
    const completed = new Journal<{ roundId: string; threadId: string }>();
    const daemon = await startFirstSendFixture({
      stateDir: state,
      projectDirectory: a.path,
      adapter: "replay",
      point: "local-diff",
      onStage(name) {
        stage = name;
      },
      ipc(message) {
        const ended = v.safeParse(
          v.object({ event: v.literal("completed"), roundId: v.string(), threadId: v.string() }),
          message,
        );
        if (ended.success) completed.push(ended.output);
      },
    });
    closers.push(() => daemon.close());
    let projectB: ProjectId | null = null;
    if (!single) {
      stage = "registering project B";
      const path = join(root, "b");
      git(root, "init", "-b", "main", path);
      bound(path, second);
      const { receipt } = await daemon.client.send("project.register", {
        realPath: realpathSync.native(path),
      });
      projectB = accepted(receipt, "projectRegistered").project.id;
    }
    stage = "registering the browser's device";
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
      const deviceId = v.parse(DeviceIdSchema, "issue-browser-device"),
        keyId = v.parse(DeviceKeyIdSchema, "issue-browser-key");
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
    stage = "launching the browser";
    const browser = await launchBrowser();
    closers.push(() => browser.close());
    const context = await browser.newContext();
    closers.push(() => context.close());
    stage = "connecting the browser page to the daemon";
    const send = await browserClient(
      await context.newPage(),
      credentials,
      () => daemon.stderrTail(),
      receipts,
    );
    return {
      peer,
      forge,
      send,
      /** Sends one signed request from the page and requires the named result. */
      async request<K extends RequestResult["kind"]>(method: string, payload: unknown, kind: K) {
        return accepted(await send(method, payload), kind);
      },
      projectA: daemon.project.id,
      projectB,
      /** Starts a thread in project A and waits for its first round to end. */
      async thread() {
        const turn = accepted(
          (await daemon.client.send("thread.start", daemon.payload)).receipt,
          "threadStarted",
        );
        await completed
          .until(
            (ended) => ended.roundId === turn.roundId && ended.threadId === turn.threadId,
            0,
            dispatchObservationMs,
          )
          .catch((error) => {
            throw Error(
              `The thread's first round did not end. Daemon stderr:\n${daemon.stderrTail()}`,
              { cause: error },
            );
          });
        return v.parse(ThreadIdSchema, turn.threadId);
      },
      /** Requests that reached the peer and were not reads. */
      mutations: () =>
        forge.ledger.filter(
          (call) => call.kind === "api" && call.method !== "GET" && call.path !== "/graphql",
        ),
      /** Everything the device was sent and the daemon's own diagnostics. */
      disclosed: () => receipts.join("\n") + daemon.stderrTail(),
      close,
    };
  } catch (error) {
    await close().catch(() => {});
    const reason = error instanceof Error ? error.message : String(error);
    throw Error(`Issue fixture failed while ${stage}: ${reason}`, { cause: error });
  }
}
export type IssueScenario = Awaited<ReturnType<typeof open>>;
/** Closes the browser, the daemon and then the HTTPS peer before the case root is removed. */
export function issueScenario(
  repositories: PeerRepository[],
  run: (f: IssueScenario) => Promise<void>,
  single = false,
) {
  return withState(async (dir) => {
    const f = await open(dir, repositories, single);
    try {
      await run(f);
    } finally {
      await f.close();
    }
  });
}
