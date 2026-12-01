import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Page } from "playwright";
import * as v from "valibot";
import {
  CommandReceiptSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  ProjectCreationSchema,
  type CommandReceipt,
  type Project,
  type ProjectCreation,
} from "@kraka/protocol";
import { hashId, openReceiptReader, writerStart } from "@kraka/environment";
import { openAccessHost } from "@kraka/daemon/testing";
import { launchBrowser } from "../shared/browser-selection";
import {
  accepted,
  configureLocalOwner,
  productRoot,
  startFirstSendFixture,
} from "../common/first-send";
import { git } from "../shared/seed-git";
import type { FixtureCredentials } from "../worktree/local-diff-browser";
import { within } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import { startRelayController } from "../shared/upload-pack-relay";

/** Dispatch includes a checkpoint capture, so a round can take this long to report its end. */
export const observationMs = 60_000;
type BrowserAPI = typeof globalThis & {
  S53Client: {
    connect(input: FixtureCredentials): Promise<{
      request(method: string, payload: unknown, commandId?: string): Promise<CommandReceipt>;
    }>;
    watch(client: unknown, operationId: string): void;
    settled(operationId: string): Promise<ProjectCreation[]>;
  };
};
const event = v.object({
  event: v.string(),
  point: v.optional(v.string()),
  creation: v.optional(ProjectCreationSchema),
  roundId: v.optional(v.string()),
  deliveryId: v.optional(v.string()),
  threadId: v.optional(v.nullable(v.string())),
  worktreeId: v.optional(v.string()),
  phase: v.optional(v.string()),
  generation: v.optional(v.string()),
  claim: v.optional(v.nullable(v.object({ phase: v.string(), generation: v.string() }))),
});
export type ProjectsEvent = v.InferOutput<typeof event>;
const storedOperation = v.object({
  creation: ProjectCreationSchema,
  clone: v.nullable(
    v.object({
      target: v.string(),
      cancelRequested: v.boolean(),
      child: v.nullable(v.object({ pid: v.number(), startedAt: v.number() })),
    }),
  ),
});
/** Windows only: the processes whose image or command line names this case's directory. */
async function caseProcesses(dir: string) {
  if (process.platform !== "win32") return "not collected on " + process.platform;
  try {
    const child = Bun.spawn(
      [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$n=$env:KRAKA_FIXTURE_NAME; Get-CimInstance Win32_Process | Where-Object { ($_.ExecutablePath -and $_.ExecutablePath.Contains($n)) -or ($_.CommandLine -and $_.CommandLine.Contains($n)) } | ForEach-Object { '' + $_.ProcessId + ' parent ' + $_.ParentProcessId + ' ' + $_.Name + ' ' + $_.CommandLine.Substring(0, [Math]::Min(160, $_.CommandLine.Length)) }",
      ],
      {
        env: { ...process.env, KRAKA_FIXTURE_NAME: basename(dir) },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: 20000,
      },
    );
    return (await new Response(child.stdout).text()).trim().split(/\r?\n/);
  } catch (error) {
    return "not collected: " + String(error);
  }
}

/** The signed session of one fresh browser profile. Every business call of a case goes through it. */
async function openBrowser(credentials: FixtureCredentials) {
  const driver = await launchBrowser();
  try {
    const context = await driver.newContext();
    const page: Page = await context.newPage();
    const url = new URL("/s53", credentials.url);
    url.protocol = "http:";
    await page.goto(url.href);
    const client = await page.evaluateHandle(
      (c) => (globalThis as BrowserAPI).S53Client.connect(c),
      credentials,
    );
    return {
      version: driver.version(),
      async request(method: string, payload: unknown, commandId: string = crypto.randomUUID()) {
        return v.parse(
          CommandReceiptSchema,
          await client.evaluate((c, r) => c.request(r.method, r.payload, r.commandId), {
            method,
            payload,
            commandId,
          }),
        );
      },
      /** Installs the page's listener for an operation before its command exists. */
      watch: (operationId: string) =>
        client.evaluate((c, id) => (globalThis as BrowserAPI).S53Client.watch(c, id), operationId),
      async settled(operationId: string) {
        return v.parse(
          v.array(ProjectCreationSchema),
          await page.evaluate(
            (id) => (globalThis as BrowserAPI).S53Client.settled(id),
            operationId,
          ),
        );
      },
      async close() {
        try {
          await context.close();
        } finally {
          await driver.close();
        }
      },
    };
  } catch (error) {
    await driver.close();
    throw error;
  }
}
export type ProjectsBrowser = Awaited<ReturnType<typeof openBrowser>>;

/** A device the fixture owner confirms on the protected daemon, with the key the page signs with. */
async function confirmDevice(state: string) {
  const access = await openAccessHost(state, {
    present: async () => true,
    approve: async () => true,
  });
  try {
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = v.parse(
      v.object({
        kty: v.literal("EC"),
        crv: v.literal("P-256"),
        x: v.string(),
        y: v.string(),
        d: v.string(),
      }),
      keys.privateKey.export({ format: "jwk" }),
    );
    const deviceId = v.parse(DeviceIdSchema, "projects-browser-device"),
      keyId = v.parse(DeviceKeyIdSchema, "projects-browser-key");
    const point = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(key.x, "base64url"),
      Buffer.from(key.y, "base64url"),
    ]);
    await access.trusted.confirm({
      kind: "bootstrap",
      environment: access.identity,
      deviceId,
      keyId,
      publicKey: v.parse(P256PublicKeySchema, point.toString("base64url")),
    });
    const device = access.store.device(deviceId);
    if (!device) throw Error("Fixture device registration failed");
    return {
      identity: access.identity,
      principal: device.principal,
      signer: { kind: "device" as const, deviceId, keyId },
      privateKey: key,
    };
  } finally {
    access.close();
  }
}

/**
 * One fresh environment for a numbered case: the writer with the replay peer, the upload-pack
 * relay, a confirmed browser device, and the ordered witness events the writer reports.
 */
export async function startProjectsCase(dir: string) {
  const root = realpathSync.native(dir);
  const state = join(root, "state");
  // The product's private-directory entry creates the state directory, so its owner check holds.
  await configureLocalOwner(state);
  const build = await Bun.build({
    entrypoints: [join(productRoot, "tools/fixtures/project/projects-browser.ts")],
    format: "iife",
    target: "browser",
    outdir: state,
    naming: "s53-client.js",
  });
  if (!build.success) throw Error(build.logs.join("\n"));
  const relay = await startRelayController(root);
  writeFileSync(join(state, "clone-options.json"), JSON.stringify(relay.options));
  const events = new Journal<ProjectsEvent>();
  const start = () =>
    startFirstSendFixture({
      stateDir: state,
      projectDirectory: join(root, "home"),
      adapter: "replay",
      point: "projects",
      ipc(message) {
        const parsed = v.safeParse(event, message);
        if (parsed.success) events.push(parsed.output);
      },
    });
  let daemon = await start().catch(async (error) => {
    await relay.close();
    throw error;
  });
  let browser: ProjectsBrowser | undefined;
  async function close() {
    try {
      await browser?.close();
    } finally {
      try {
        await daemon.close();
      } finally {
        await relay.close();
      }
    }
  }
  try {
    const device = await confirmDevice(state);
    const open = async () => {
      await browser?.close();
      browser = undefined;
      browser = await openBrowser({ ...device, url: daemon.instance.endpoint });
      return browser;
    };
    const first = await open();
    /** What a missing signal leaves behind: each operation as stored, its helper, and the daemon's log. */
    async function diagnose() {
      const operations = [];
      const db = openReceiptReader(state);
      try {
        for (const { data } of db
          .query<{ data: string }, []>("SELECT data FROM project_creations")
          .all()) {
          const row = v.parse(storedOperation, JSON.parse(data));
          const helper = row.clone?.child;
          operations.push({
            operationId: row.creation.operationId,
            state: row.creation.state,
            cancelRequested: row.clone?.cancelRequested,
            helper,
            helperAlive: helper
              ? (await writerStart(helper.pid).catch(() => null)) === helper.startedAt
              : null,
            destination:
              row.clone && existsSync(row.clone.target) ? readdirSync(row.clone.target) : null,
            exitRecords: existsSync(join(state, "project-clones"))
              ? readdirSync(join(state, "project-clones"))
              : [],
          });
        }
      } finally {
        db.close(true);
      }
      return JSON.stringify({
        operations,
        daemonAlive: daemon.child.exitCode === null && daemon.child.signalCode === null,
        processes: await caseProcesses(root),
        daemonStderr: daemon.stderrTail(),
      });
    }
    const explained = async (message: string, cause: unknown) =>
      Error(`${message}; ${await diagnose().catch((e) => "no diagnosis: " + String(e))}`, {
        cause,
      });
    const until = (label: string, match: (e: ProjectsEvent) => boolean, since = 0) =>
      events.until(match, since, observationMs).catch(async (cause) => {
        const seen = events.items.slice(-8).map((e) => `${e.event}:${e.point ?? e.phase ?? ""}`);
        throw await explained(`Missing ${label}; observed ${seen.join(", ")}`, cause);
      });
    return {
      root,
      state,
      relay,
      events,
      until,
      browserVersion: first.version,
      get daemon() {
        return daemon;
      },
      get browser() {
        if (!browser) throw Error("Browser is closed");
        return browser;
      },
      /** Waits for one witness the project service reported for an operation. */
      witness: (operationId: string, point: string) =>
        until(
          `${point} for ${operationId}`,
          (e) =>
            e.event === "projectCreation" &&
            e.point === point &&
            e.creation?.operationId === operationId,
        ),
      /** The records the page's listener collected, ending with the settled one. */
      async settled(operationId: string) {
        if (!browser) throw Error("Browser is closed");
        return within(
          browser.settled(operationId),
          observationMs,
          `Settlement of ${operationId}`,
        ).catch(async (cause) => {
          throw await explained(`Operation ${operationId} did not settle`, cause);
        });
      },
      /** A failed expectation about an operation carries the same evidence as a missing signal. */
      diagnose,
      /** The round's dispatch work, including its replay delivery, has completed. */
      ended: (roundId: string) =>
        until(`end of round ${roundId}`, (e) => e.event === "roundEnded" && e.roundId === roundId),
      /** Every delivery the replay executor recorded, by delivery ID. */
      ledger: () => readdirSync(state).filter((name) => name.startsWith("peer-")),
      async projects() {
        if (!browser) throw Error("Browser is closed");
        return accepted(await browser.request("project.list", {}), "projectList").projects;
      },
      /** A setup command for new worktrees of this project, as the prerequisite's policy file. */
      setup(project: Project, command: string[]) {
        const policies = join(state, "project-policies");
        mkdirSync(policies, { recursive: true });
        writeFileSync(
          join(policies, `${hashId(project.id)}.json`),
          JSON.stringify({ setup: command, rows: [] }),
        );
      },
      /** Stops the writer and its browser, lets the fixture change the disk, then starts both again. */
      async restart(between: () => void | Promise<void>) {
        await browser?.close();
        browser = undefined;
        await daemon.close();
        await between();
        daemon = await start();
        return open();
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type ProjectsCase = Awaited<ReturnType<typeof startProjectsCase>>;

/** A repository whose bytes survive any platform's line-ending settings, with two commits. */
export function seedRepository(parent: string, name: string) {
  const path = join(parent, name);
  git(parent, "init", "-q", "-b", "main", path);
  git(path, "config", "core.autocrlf", "false");
  writeFileSync(join(path, ".gitattributes"), "* -text\n");
  writeFileSync(join(path, "readme.md"), "first line\r\nsecond line");
  git(path, "add", ".");
  git(path, "commit", "-q", "-m", "first");
  mkdirSync(join(path, "src"));
  writeFileSync(join(path, "src", "notes.txt"), "naïve café ☕\n");
  git(path, "add", ".");
  git(path, "commit", "-q", "-m", "second");
  return { path, head: git(path, "rev-parse", "HEAD") };
}
/** A disposable bare remote of a seeded repository. */
export function seedRemote(parent: string) {
  const seed = seedRepository(parent, "seed");
  const remote = join(parent, "remote.git");
  git(parent, "clone", "-q", "--bare", seed.path, remote);
  return { remote, head: seed.head, files: [".gitattributes", "readme.md", "src/notes.txt"] };
}
export function blob(repository: string, path: string) {
  const result = Bun.spawnSync(["git", "-C", repository, "cat-file", "blob", `HEAD:${path}`], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30000,
  });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return Buffer.from(result.stdout);
}
