// Live cases 2 when KRAKA_LINK_CASES=native; skips allowed; exact names [
//   "native > 1. Directory and lost reply (native, J-1.1 registered-project route)",
//   "native > 2. Desktop scheme delivery (native)"
// ]
// Live cases 3 when KRAKA_LINK_CASES=routed; skips allowed; exact names [
//   "routed > 3. Archived history on the phone (routed, J-3.3)",
//   "routed > 4. Follow-up (routed, J-3.5)",
//   "routed > 5. Wrong identity (routed)"
// ]
import { describe, expect, test } from "bun:test";
import { createHash, X509Certificate } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BrowserContext, Page } from "playwright";
import * as v from "valibot";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  DesktopOpenRequestSchema,
  DesktopOpenRequestIdSchema,
  EnvironmentIdSchema,
  HistoryPageSchema,
  MessageIdSchema,
  PairingCompletedSchema,
  PairingPendingSchema,
  ProjectIdSchema,
  SyncCursorSchema,
  isTerminalRoundPhase,
  type ProjectId,
} from "@kraka/protocol";
import {
  formatThreadCompanionLink,
  formatThreadLink,
  type ThreadCache,
} from "@kraka/client-runtime";
import { desktopOpenEndpoint } from "@kraka/client-runtime/desktop-open";
import type { InstalledThread } from "@kraka/client-runtime/native-thread";
import { modulePath, phase, pin } from "../../fixtures/browser/browser";
import { certificate } from "../../fixtures/shared/browser-cert";
import { mobile, routedBrowser } from "../../fixtures/browser/browser-routed";
import {
  launchBrowserProfile,
  nativeBrowserSkipReason,
} from "../../fixtures/shared/browser-selection";
import { installedFollow } from "../../fixtures/desktop/handoff-host";
import { handoffOrigin } from "../../fixtures/desktop/handoff-route";
import { installDesktop } from "../../fixtures/desktop/installed-desktop";
import {
  installLinkObserver,
  launchLinkDesktop,
  type LinkDesktop,
  type LinkDesktopInput,
} from "../../fixtures/desktop/link-desktop";
import { linkHost, type LinkHost } from "../../fixtures/desktop/link-host";
import { linkRoute, type LinkRoute } from "../../fixtures/desktop/link-route";
import { openRelay, submitOpenBytes } from "../../fixtures/desktop/open-relay";
import { approve } from "../../fixtures/common/paired-project";
import { removeFixtureState } from "../../fixtures/shared/replay-process";
import { remoteEnvironment } from "../../fixtures/ssh/ssh-route";

// Five cases in two groups. The group defaults to native:
//   bun test tools/live/dedicated/open-project-thread-link.live.test.ts
//   KRAKA_LINK_CASES=routed bun test tools/live/dedicated/open-project-thread-link.live.test.ts   (Compose desktop peer)
// The routed group always uses the installed Electron host of the Compose desktop peer. For the
// native group KRAKA_LINK_DESKTOP=electron selects it, which only a CI job prepares. Without it the
// native group drives the same main-process host without the Electron shell.
// KRAKA_LINK_CASES=loopback rehearses the routed cases on loopback TLS with the installed Chrome.
const selected = process.env.KRAKA_LINK_CASES ?? "native";
if (selected !== "native" && selected !== "routed" && selected !== "loopback")
  throw Error("KRAKA_LINK_CASES must be native, routed or loopback");
const routed = selected === "routed";
if (routed && !(process.env.CI === "true" && process.env.KRAKA_FIXTURE_DESKTOP === "1"))
  throw Error("The routed group needs the Compose desktop peer and its installed Electron");
const electron = routed || process.env.KRAKA_LINK_DESKTOP === "electron";
if (electron && process.env.CI !== "true") throw Error("Electron runs only in CI");
if (electron && selected === "loopback") throw Error("The loopback rehearsal has no Electron host");

/** A new private directory under the system's temporary one, by its physical path. */
const physicalTemp = async (prefix: string) =>
  realpathSync.native(await mkdtemp(join(tmpdir(), prefix)));

/** Native turns the peer started, as its control channel reported them. */
const nativeTurns = (host: LinkHost, text?: string) =>
  host.events.items.filter((e) => e.event === "turn" && (text === undefined || e.text === text))
    .length;

const openRecord = v.object({
  kind: v.string(),
  requestId: DesktopOpenRequestIdSchema,
  reason: v.optional(v.string()),
  environmentId: v.optional(EnvironmentIdSchema),
  projectId: v.optional(ProjectIdSchema),
});
const linkRecord = v.object({
  kind: v.literal("threadLink"),
  source: v.picklist(["initial", "running"]),
  outcome: v.string(),
  environmentId: v.optional(v.string()),
  threadId: v.optional(v.string()),
});

/**
 * Run a case body with its list of things to stop. Whatever happens, the clients stop first,
 * then the daemon and its children, and the case directory is removed last.
 */
async function scoped(dir: string, body: (stops: Array<() => unknown>) => Promise<void>) {
  const stops: Array<() => unknown> = [];
  const failures: unknown[] = [];
  try {
    await body(stops);
  } catch (error) {
    failures.push(error);
  }
  for (const stop of stops.reverse())
    try {
      await stop();
    } catch (error) {
      failures.push(error);
    }
  try {
    await removeFixtureState(dir);
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, "Link case and its teardown failed");
}

type NativeCase = {
  dir: string;
  host: LinkHost;
  /** A short private directory per desktop profile, so its socket path fits the platform limit. */
  runtimeDir(name: string): Promise<string>;
  /**
   * Pair a new desktop profile on one project, optionally with a view of a second one, and
   * launch it. No profile has a right at the environment.
   */
  launch(
    profile: string,
    first: LinkDesktopInput["first"],
    access: { pairedOn: ProjectId; alsoViews?: ProjectId },
  ): Promise<LinkDesktop>;
};
/** One case: its own installation, state, clones, profiles and device registrations. */
async function nativeCase(run: (f: NativeCase) => Promise<void>) {
  const dir = await physicalTemp("kraka-link-");
  await scoped(dir, async (stops) => {
    const host = await linkHost(dir);
    stops.push(host.close);
    if (electron) {
      await installDesktop(host.prefix);
      await installLinkObserver(host.prefix);
    }
    const runtimes = new Map<string, string>();
    await run({
      dir,
      host,
      async runtimeDir(name) {
        let made = runtimes.get(name);
        if (!made) {
          made = await physicalTemp("kl-");
          const created = made;
          stops.push(() => removeFixtureState(created));
          runtimes.set(name, made);
        }
        return made;
      },
      async launch(profile, first, access) {
        const profileDir = join(dir, profile);
        // Each profile is its own device, paired through the product's pairing exchange.
        const registered = await host.pairProfileOn(profileDir, access.pairedOn);
        if (access.alsoViews)
          await host.grantProjectView(registered.principal.id, access.alsoViews);
        const desktop = await launchLinkDesktop(
          {
            installPrefix: host.prefix,
            bin: host.site.bin,
            profileDir,
            stateDir: host.site.state,
            runtimeDir: await this.runtimeDir(profile),
            first,
          },
          electron,
        );
        stops.push(desktop.quit);
        return desktop;
      },
    });
  });
}

/** Run the installed `kraka open` and read its one record, its diagnostics and its exit status. */
async function kraka(host: LinkHost, runtimeDir: string, cwd: string, args: string[]) {
  const child = Bun.spawn([host.site.bin, "open", ...args], {
    cwd,
    env: { ...host.site.env, KRAKA_DESKTOP_RUNTIME_DIR: runtimeDir },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { record: v.parse(openRecord, JSON.parse(stdout.trim())), stderr, exitCode };
}

describe.skipIf(selected !== "native")("native", () => {
  test("1. Directory and lost reply (native, J-1.1 registered-project route)", async () => {
    await nativeCase(async (f) => {
      const { host } = f;
      const E = host.identity.id,
        { A, B } = host.clones;
      // J-1.1: the writable environment, B's record as registration returned it, and the instance.
      expect(host.projectB).toMatchObject({ environmentId: E, root: { realPath: B } });
      expect(host.projectA.root?.realPath).toBe(A);
      // Both clones name the one origin they were cloned from, and so share a repository identity.
      expect(host.clones.origin(B)).toBe(host.clones.origin(A));
      expect(host.projectB.root?.repository).toEqual(host.projectA.root?.repository ?? null);
      expect(host.projectB.root?.origin).toEqual(host.projectA.root?.origin ?? null);
      expect(host.projectB.id).not.toBe(host.projectA.id);
      // The enabled instance selected for B, by ID and label.
      expect(host.instance).toMatchObject({
        instanceId: "peer",
        displayName: "Peer",
        enabled: true,
      });

      // The desktop is paired on project B alone: it reads B and B's thread, and nothing of A.
      const work = await host.threadInB();
      const desktop = await f.launch(
        "desktop-profile",
        { environmentId: E, threadId: work.threadId },
        { pairedOn: host.projectB.id },
      );
      await desktop.until({ kind: "openEndpoint", state: "listening" });
      expect((await desktop.installed(work.threadId)).environmentId).toBe(E);

      const hostEndpoint = desktopOpenEndpoint({
        KRAKA_DESKTOP_RUNTIME_DIR: await f.runtimeDir("desktop-profile"),
      });
      const relayDir = await f.runtimeDir("relay");
      const relay = await openRelay(
        desktopOpenEndpoint({ KRAKA_DESKTOP_RUNTIME_DIR: relayDir }),
        hostEndpoint,
      );
      try {
        // The acknowledgement is lost after the window accepted B. The command does not retry.
        relay.dropNextAcknowledgement();
        const lost = await kraka(host, relayDir, dirname(B), ["B"]);
        expect(lost.record.kind).toBe("unconfirmed");
        expect(lost.exitCode).toBe(1);
        expect(lost.stderr).toContain(`unconfirmed (request ${lost.record.requestId})`);
        const exchange = await relay.exchanges.until((item) => item.kind === "dropped");
        const request = v.parse(DesktopOpenRequestSchema, JSON.parse(exchange.request.toString()));
        expect(request).toEqual({
          kind: "desktop.open",
          requestId: lost.record.requestId,
          directory: B,
        });
        const accepted = await desktop.until({ kind: "projectOpened" });
        // The exact request ID and bytes again, on the host's own endpoint.
        const replayed = await submitOpenBytes(hostEndpoint, exchange.request);
        expect(replayed).toEqual({
          kind: "opened",
          requestId: lost.record.requestId,
          environmentId: E,
          projectId: host.projectB.id,
        });
        // Counts are read after the final matching reply.
        const event = {
          requestId: lost.record.requestId,
          environmentId: E,
          projectId: host.projectB.id,
          root: B,
        };
        expect(accepted.record).toEqual({ kind: "projectOpened", ...event });
        expect(await desktop.projectOpens()).toEqual([event]);
        expect(
          (await desktop.observations()).filter((record) => record.kind === "projectOpened"),
        ).toHaveLength(1);
        const processes = await desktop.processes();
        expect(processes).toMatchObject({ starts: 1, browsers: 1, windows: 1 });
        expect(processes.pid).toBe(desktop.runtime.pid);
        // A directory nobody registered is refused as unregistered.
        const outside = await kraka(host, relayDir, f.dir, ["."]);
        expect(outside.record).toMatchObject({ kind: "refused", reason: "unregistered" });
        expect(outside.exitCode).toBe(1);
        // A is registered, but this desktop has no view of it. The answer is the same one, so
        // the command cannot tell a hidden project from a directory without a project.
        const hidden = await kraka(host, relayDir, dirname(A), ["A"]);
        expect({ ...hidden.record, requestId: null }).toEqual({
          ...outside.record,
          requestId: null,
        });
        expect(hidden.exitCode).toBe(1);
        expect(await desktop.projectOpens()).toEqual([event]);
        console.info(
          JSON.stringify({
            case: 1,
            desktop: desktop.runtime,
            git: host.clones.version,
            archive: { version: host.artifact.version, sha256: host.artifact.sha256 },
            requestId: lost.record.requestId,
            windowOpens: 1,
            processStarts: processes.starts,
          }),
        );
      } finally {
        await relay.close();
      }
    });
  }, 240000);

  test("2. Desktop scheme delivery (native)", async () => {
    await nativeCase(async (f) => {
      const { host } = f;
      const E = host.identity.id;
      // A known active thread of project B, linked from another device's point of view.
      const linked = await host.threadInB();
      const link = formatThreadLink({ environmentId: E, threadId: linked.threadId });
      const resolved = async (desktop: LinkDesktop, source: "initial" | "running") => {
        const { record } = await desktop.until({
          kind: "threadLink",
          source,
          outcome: "opened",
          threadId: linked.threadId,
        });
        const installed = await desktop.installed(linked.threadId);
        expect(v.parse(linkRecord, record)).toMatchObject({ environmentId: E, source });
        expect(installed).toMatchObject({ environmentId: E, threadId: linked.threadId });
        expect(
          installed.rows.some(
            (row) => row.objectType === "thread" && row.value.id === linked.threadId,
          ),
        ).toBe(true);
        return installed;
      };

      // First launch: the link is the initial URL argument of a new process.
      const initial = await f.launch("initial-profile", { link }, { pairedOn: host.projectB.id });
      const first = await resolved(initial, "initial");
      expect(await initial.processes()).toMatchObject({ starts: 1, browsers: 1, windows: 1 });
      await initial.quit();

      // Second launch: the host already runs on another thread when the link arrives.
      // It is paired on A, where its own thread lives, and may also view B, where the link leads.
      const running = await f.launch(
        "running-profile",
        { environmentId: E, threadId: host.initial.threadId },
        { pairedOn: host.projectA.id, alsoViews: host.projectB.id },
      );
      await running.installed(host.initial.threadId);
      const before = await running.processes();
      const delivery = await running.deliver(link);
      expect(delivery.exitCode).toBe(0);
      const second = await resolved(running, "running");
      const after = await running.processes();
      // The second launch ended. The one main process and its one window took the link.
      expect(after).toMatchObject({ pid: before.pid, browsers: 1, windows: 1 });
      expect(after.pid).toBe(running.runtime.pid);
      expect(second.deviceId).not.toBe(first.deviceId);
      // A path or a damaged link is not a thread address and moves nothing.
      await running.deliver("kraka://thread/" + encodeURIComponent(E));
      await running.until({ kind: "threadLink", source: "running", outcome: "malformed" });
      expect((await running.installed(linked.threadId)).threadId).toBe(linked.threadId);
      console.info(
        JSON.stringify({
          case: 2,
          desktop: running.runtime,
          archive: { version: host.artifact.version, sha256: host.artifact.sha256 },
          initial: first.head.through,
          running: second.head.through,
          mainProcesses: after.browsers,
        }),
      );
    });
  }, 240000);
});

/** The phone's side of a case: its trusted origin, the counting route in front of the daemon, and its browser. */
type PhoneNetwork = {
  kind: "routed" | "loopback";
  origin: string;
  route: LinkRoute;
  browser(): Promise<{ context: BrowserContext; close(): Promise<void> }>;
  /** Take away, and give back, the phone's path to the trusted origin. */
  disconnect(): Promise<void>;
  restore(): Promise<void>;
  /** Evidence of the path the phone's packets take. */
  evidence(): Promise<unknown>;
  close(): Promise<void>;
};
/** The inherited two-segment private network: the phone reaches the desktop peer through the router. */
async function composeNetwork(dir: string): Promise<PhoneNetwork> {
  const route = linkRoute({
    hostname: "10.78.41.10",
    port: 8443,
    origin: handoffOrigin,
    tls: { cert: "/fixture/leaf.pem", key: "/fixture/leaf.key" },
  });
  try {
    const remote = await routedBrowser(join(dir, "mobile"));
    return {
      kind: "routed",
      origin: handoffOrigin,
      route,
      async browser() {
        const launched = await remote.launch();
        await mobile("/routed");
        return launched;
      },
      disconnect: async () => void (await mobile("/disconnect")),
      restore: async () => void (await mobile("/routed")),
      evidence: async () => JSON.parse(await mobile("/route"))[0],
      async close() {
        try {
          await remote.close();
        } finally {
          await route.stop();
        }
      },
    };
  } catch (error) {
    await route.stop();
    throw error;
  }
}
/** A local rehearsal on loopback TLS with the installed Chrome. It is no evidence of a private route. */
async function loopbackNetwork(dir: string): Promise<PhoneNetwork> {
  const skip = await nativeBrowserSkipReason();
  if (skip) throw Error(skip);
  const tls = await certificate(dir);
  const pinned = createHash("sha256")
    .update(new X509Certificate(tls.ca).publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
  const route = linkRoute({ tls });
  return {
    kind: "loopback",
    origin: route.origin,
    route,
    async browser() {
      const context = await launchBrowserProfile(join(dir, "phone-profile"), pinned);
      return { context, close: () => context.close() };
    },
    async disconnect() {
      route.hold();
      route.cut();
    },
    restore: async () => route.release(),
    evidence: async () => ({ gateway: "loopback" }),
    close: () => route.stop(),
  };
}

type PhoneCondition = {
  message?: string;
  /** A round of the thread and the phase kinds that satisfy the wait. */
  round?: { id: string; phases: string[] };
  archived?: boolean;
};
const phoneView = v.object({
  rows: HistoryPageSchema.entries.rows,
  head: SyncCursorSchema,
  permissions: v.array(v.string()),
});
/** The phone's installed and acknowledged head of its open thread, once it meets the condition. */
async function phoneHead(page: Page, condition: PhoneCondition = {}) {
  return v.parse(
    phoneView,
    await page.evaluate(
      async ({ path, condition }) => {
        const thread = (await import(path)).pageThread;
        return new Promise<unknown>((resolve, reject) => {
          const off = thread.subscribe(check);
          const deadline = setTimeout(() => {
            off();
            reject(
              Error(
                `Timed out waiting for the phone head ${JSON.stringify(condition)}; installed ${thread.status.installed?.through ?? "none"}, session ${thread.status.session?.phase ?? "none"}`,
              ),
            );
          }, 45000);
          function check() {
            const { installed, acknowledged, permissions } = thread.status;
            if (
              !thread.current ||
              !installed ||
              !acknowledged ||
              installed.through !== acknowledged.through
            )
              return;
            const cache: ThreadCache = thread.cache;
            const view = Object.values(cache.scopes).find(
              ({ cursor }) =>
                cursor.scope.kind === "thread" &&
                cursor.scope.threadId === thread.scope.threadId &&
                cursor.through === acknowledged.through,
            );
            if (!view) return;
            const rows = Object.keys(view.members).flatMap((key) => cache.rows[key]?.row ?? []);
            if (
              condition.message &&
              !rows.some(
                (row) => row.objectType === "message" && row.value.id === condition.message,
              )
            )
              return;
            const wanted = condition.round;
            if (
              wanted &&
              !rows.some(
                (row) =>
                  row.objectType === "round" &&
                  row.value.id === wanted.id &&
                  wanted.phases.includes(row.value.attempt.phase.kind),
              )
            )
              return;
            if (
              condition.archived &&
              !rows.some(
                (row) =>
                  row.objectType === "thread" &&
                  row.value.id === thread.scope.threadId &&
                  row.value.lifecycle?.archivedAt != null,
              )
            )
              return;
            off();
            clearTimeout(deadline);
            resolve({ rows, head: acknowledged, permissions });
          }
          check();
        });
      },
      { path: modulePath, condition },
    ),
  );
}
const linkOutcome = v.looseObject({
  kind: v.string(),
  environmentId: v.optional(v.string()),
  threadId: v.optional(v.string()),
});
/** Wait until the page shows a link outcome, then read the typed result it holds. */
async function outcome(page: Page, kind: string, timeout = 60000) {
  await page.locator(`#link[data-outcome="${kind}"]`).waitFor({ timeout });
  return v.parse(
    linkOutcome,
    await page.evaluate(async (path) => (await import(path)).pageLink, modulePath),
  );
}
/** Give the hosted link receiver an application link as data. */
async function openLink(page: Page, link: string) {
  await page.getByLabel("Thread link").fill(link);
  await page.getByRole("button", { name: "Open link" }).click();
}
const rounds = (rows: InstalledThread["rows"]) =>
  rows.flatMap((row) => (row.objectType === "round" ? [row.value] : []));
const messageIds = (rows: readonly { objectType: string; value: { id: string } }[]) =>
  rows.flatMap((row) => (row.objectType === "message" ? [row.value.id] : [])).sort();

type PhoneCase = {
  dir: string;
  host: LinkHost;
  net: PhoneNetwork;
  desktop: LinkDesktop;
  /** The installed command-line client, following the thread from the desktop side. */
  cli: ReturnType<typeof installedFollow>;
  context: BrowserContext;
  phone: Page;
  /** Run an installed `kraka threads` command as the owner and read its one JSON record. */
  threads(...args: string[]): Promise<unknown>;
  stops: Array<() => unknown>;
};
/** One case: its own installation, state, desktop profile, phone profile and device registrations. */
async function phoneCase(run: (f: PhoneCase) => Promise<void>) {
  const dir = await physicalTemp("kraka-link-");
  await scoped(dir, async (stops) => {
    // The phone's trusted origin exists before the daemon starts, because the daemon admits that one origin.
    const net = routed ? await composeNetwork(dir) : await loopbackNetwork(dir);
    stops.push(net.close);
    const host = await linkHost(dir, net.origin);
    stops.push(host.close);
    const endpoint = host.publication.endpoint;
    net.route.point(new URL(endpoint.replace(/^ws/, "http")).origin, "E");
    if (electron) {
      await installDesktop(host.prefix);
      await installLinkObserver(host.prefix);
    }
    const E = host.identity.id,
      T = host.initial.threadId;
    const profileDir = join(dir, "desktop-profile");
    // The desktop is its own device, paired on project A alone.
    await host.pairProfileOn(profileDir, host.projectA.id);
    const runtimeDir = await physicalTemp("kl-");
    stops.push(() => removeFixtureState(runtimeDir));
    const desktop = await launchLinkDesktop(
      {
        installPrefix: host.prefix,
        bin: host.site.bin,
        profileDir,
        stateDir: host.site.state,
        runtimeDir,
        first: { environmentId: E, threadId: T },
      },
      electron,
    );
    stops.push(desktop.quit);
    const cli = installedFollow(host.site, T);
    stops.push(cli.close);
    const browser = await net.browser();
    stops.push(browser.close);
    const phone = browser.context.pages()[0] ?? (await browser.context.newPage());
    await phone.goto(net.origin);
    // The phone pairs as its own device with the default rights on project A.
    await pin(phone, host.identity);
    await phone.getByLabel("Project ID").fill(host.projectId);
    await phone.getByLabel("Invite ID").fill(host.inviteId);
    for (const right of DEFAULT_DEVICE_PERMISSIONS)
      await phone.getByLabel(right, { exact: true }).check();
    await phone.getByRole("button", { name: "Request pairing" }).click();
    await phone.locator("#application").waitFor();
    const pending = v.parse(
      PairingPendingSchema,
      await phone.evaluate(async (path) => (await import(path)).pagePairing, modulePath),
    );
    expect(await host.nextHostRecord(PairingPendingSchema)).toEqual(pending);
    await approve(host.owner, pending);
    expect((await host.nextHostRecord(PairingCompletedSchema)).requestId).toBe(pending.requestId);
    await phase(phone, "sendable");
    const devices = new Set([
      pending.deviceId,
      (await desktop.installed(T)).deviceId,
      (await cli.at(() => true)).deviceId,
    ]);
    expect(devices.size).toBe(3);
    await run({
      dir,
      host,
      net,
      desktop,
      cli,
      context: browser.context,
      phone,
      stops,
      async threads(...args) {
        const child = Bun.spawn(
          [host.site.bin, "threads", ...args, "--environment", E, "--endpoint", endpoint],
          {
            cwd: host.site.cwd,
            env: host.site.env,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        const [stdout, stderr, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        if (code !== 0) throw Error(`kraka threads ${args.join(" ")} failed: ${stderr}`);
        return JSON.parse(stdout);
      },
    });
  });
}
const listPage = v.object({
  rows: v.array(
    v.looseObject({
      link: v.string(),
      summary: v.looseObject({
        threadId: v.string(),
        version: v.string(),
        lifecycle: v.looseObject({ archivedAt: v.nullable(v.number()) }),
      }),
    }),
  ),
});
const historyPage = v.object({
  kind: v.literal("historyPage"),
  complete: v.boolean(),
  rows: v.array(
    v.looseObject({ objectType: v.string(), value: v.looseObject({ id: v.string() }) }),
  ),
  continuation: v.nullable(v.string()),
});

// The routed group needs the Compose peers. The same three cases rehearse on loopback with
// KRAKA_LINK_CASES=loopback, under another group name that no required job accepts.
describe.skipIf(selected === "native")(routed ? "routed" : "loopback rehearsal", () => {
  test("3. Archived history on the phone (routed, J-3.3)", async () => {
    await phoneCase(async (f) => {
      const { host, phone, cli, net } = f;
      const E = host.identity.id,
        T = host.initial.threadId,
        known = host.initial.messageId;
      // The first round ends, so the thread has settled history to archive.
      host.control(host.turn, "finish");
      await host.event("root-ended");
      // The phone primes its own cache by opening the thread while it is reachable.
      await phone.getByLabel("Thread ID").fill(T);
      await phone.getByRole("button", { name: "Open thread" }).click();
      await phone.getByLabel("Message", { exact: true }).waitFor();
      await phoneHead(phone, { message: known });
      const archived = await host.archive(T);
      expect(archived.summary.lifecycle.archivedAt).not.toBeNull();
      const primed = await phoneHead(phone, { message: known, archived: true });
      // The archived list supplies the link. The direct reader and the history reader confirm
      // the thread, the known message and the older anchor before another device opens it.
      const archivedRow = async () =>
        v
          .parse(
            listPage,
            await f.threads("list", "--scope", "archived", "--project", host.projectId),
          )
          .rows.find((row) => row.summary.threadId === T);
      const listed = await archivedRow();
      const link = formatThreadLink({ environmentId: E, threadId: T });
      expect(listed?.link).toBe(link);
      expect(listed?.summary.lifecycle.archivedAt).not.toBeNull();
      expect(listed?.summary.version).toBe(archived.summary.version);
      const direct = v.parse(
        v.object({ thread: v.looseObject({ id: v.string() }) }),
        await f.threads("open", link),
      );
      expect(direct.thread.id).toBe(T);
      const history = v.parse(
        historyPage,
        await f.threads("history", "--thread", T, "--kind", "messages"),
      );
      expect(messageIds(history.rows)).toContain(known);
      expect(history.complete).toBe(history.continuation === null);
      const settled = await cli.at(
        (record) =>
          record.rows.some(
            (row) => row.objectType === "thread" && row.value.lifecycle?.archivedAt != null,
          ) && rounds(record.rows).every((round) => isTerminalRoundPhase(round.attempt.phase)),
      );
      const before = { rounds: rounds(settled.rows).length, turns: nativeTurns(host) };
      const requestsBefore = net.route.received("E").requests.length;

      // Offline: the application link resolves to the copy this phone saved, named as cached.
      await net.disconnect();
      await openLink(phone, link);
      const offline = await outcome(phone, "offline");
      expect(offline).toMatchObject({ environmentId: E, threadId: T });
      expect(v.parse(SyncCursorSchema, offline.cached)).toEqual(primed.head);
      expect(await phone.locator("#link").textContent()).toBe("Cached copy, offline");
      const cachedRows = v.parse(
        HistoryPageSchema.entries.rows,
        await phone.evaluate(async (path) => {
          const cache: ThreadCache = (await import(path)).pageThread.cache;
          return Object.values(cache.rows).flatMap((item) => (item.row ? [item.row] : []));
        }, modulePath),
      );
      expect(
        cachedRows.some(
          (row) =>
            row.objectType === "message" && row.value.id === known && row.value.threadId === T,
        ),
      ).toBe(true);

      // The trusted private route returns and the same link installs a fresh head.
      await net.restore();
      const opened = await outcome(phone, "opened");
      const fresh = await phoneHead(phone, { message: known, archived: true });
      expect(opened).toMatchObject({ environmentId: E, threadId: T });
      expect(fresh.head.scope).toEqual({ kind: "thread", threadId: T });
      expect(BigInt(fresh.head.through)).toBeGreaterThanOrEqual(BigInt(primed.head.through));
      const afterFirst = await cli.at((record) => record.head.through === fresh.head.through);
      expect(rounds(afterFirst.rows)).toHaveLength(before.rounds);
      expect(nativeTurns(host)).toBe(before.turns);

      // The HTTPS companion is ordinary navigation to the trusted origin.
      const companion = formatThreadCompanionLink({
        origin: net.origin,
        environmentId: E,
        threadId: T,
      });
      const navigated = await f.context.newPage();
      await phone.close();
      await navigated.goto(companion);
      expect(await outcome(navigated, "opened")).toMatchObject({ environmentId: E, threadId: T });
      const viaCompanion = await phoneHead(navigated, { message: known, archived: true });
      const authoritative = v.parse(
        HistoryPageSchema,
        await navigated.evaluate(
          async (path) => (await import(path)).pageThread.readCurrentHistory(),
          modulePath,
        ),
      );
      const again = v.parse(
        historyPage,
        await f.threads("history", "--thread", T, "--kind", "messages"),
      );
      expect(messageIds(again.rows)).toEqual(messageIds(history.rows));
      expect(messageIds([...viaCompanion.rows, ...authoritative.rows])).toEqual(
        expect.arrayContaining(messageIds(history.rows)),
      );
      // Still archived, at the version the archive committed: no open restored or changed it.
      const relisted = await archivedRow();
      expect(relisted?.summary.version).toBe(listed?.summary.version);
      const afterSecond = await cli.at(
        (record) => record.head.through === viaCompanion.head.through,
      );
      expect(rounds(afterSecond.rows)).toHaveLength(before.rounds);
      expect(nativeTurns(host)).toBe(before.turns);
      // Opening wrote nothing: no send, no lifecycle change and no new thread from the phone.
      const written = net.route
        .received("E")
        .requests.slice(requestsBefore)
        .filter((method) =>
          ["input.send", "input.steer", "thread.changeLifecycle", "thread.start"].includes(method),
        );
      expect(written).toEqual([]);
      console.info(
        JSON.stringify({
          case: 3,
          route: await net.evidence(),
          desktop: f.desktop.runtime,
          cached: primed.head.through,
          fresh: fresh.head.through,
          companion: viaCompanion.head.through,
          rounds: before.rounds,
        }),
      );
    });
  }, 300000);

  test("4. Follow-up (routed, J-3.5)", async () => {
    await phoneCase(async (f) => {
      const { host, phone, net, desktop } = f;
      const E = host.identity.id,
        T = host.initial.threadId;
      await openLink(phone, formatThreadLink({ environmentId: E, threadId: T }));
      expect(await outcome(phone, "opened")).toMatchObject({ threadId: T, canSend: true });
      const before = await phoneHead(phone);
      expect(before.permissions).toEqual(expect.arrayContaining(["thread.view", "thread.send"]));
      // The separate user action: the text is saved and queued on the phone before any send.
      await phone.evaluate(
        async (path) => (await import(path)).pageThread.disconnect(),
        modulePath,
      );
      await phone.getByLabel("Message", { exact: true }).fill("question");
      await phone.getByRole("button", { name: "Send", exact: true }).click();
      await phone.getByRole("status").filter({ hasText: "Queued on this device" }).waitFor();
      const local = v.parse(
        v.object({ commandId: v.string(), text: v.string() }),
        await phone.evaluate(async (path) => {
          const [item] = (await (await import(path)).pageThread.inspect()).queue.items;
          return { commandId: item.commandId, text: item.content.text };
        }, modulePath),
      );
      expect(local.text).toBe("question");
      expect(net.route.inputs.items).toEqual([]);
      const since = net.route.inputs.items.length;
      await phone.evaluate(async (path) => (await import(path)).pageThread.connect(), modulePath);
      // The environment accepts the original command once, with its message and round.
      const receipt = await net.route.inputs.until(
        (item) => item.kind === "receipt" && item.commandId === local.commandId,
        since,
        30000,
      );
      const message = v.parse(MessageIdSchema, receipt.messageId),
        round = v.parse(v.string(), receipt.roundId);
      // The native root of the earlier round is still running, so the accepted round is held.
      const queued = await phoneHead(phone, { message, round: { id: round, phases: ["filed"] } });
      const held = rounds(queued.rows).find((row) => row.id === round);
      expect(held?.attempt.phase).toMatchObject({ kind: "filed" });
      expect(nativeTurns(host, "question")).toBe(0);
      const sealedOnDesktop = await desktop.installed(T, message);
      expect(messageIds(sealedOnDesktop.rows).filter((id) => id === message)).toHaveLength(1);
      expect(sealedOnDesktop.deviceId).not.toBe(undefined);

      // Release the earlier root. The same round starts work, with the time it actually began.
      host.control(host.turn, "finish");
      await host.event("root-ended");
      await host.events.until((e) => e.event === "turn" && e.text === "question", 0, 40000);
      const working = await phoneHead(phone, {
        message,
        round: { id: round, phases: ["working", "closing", "finished"] },
      });
      const started = rounds(working.rows).find((row) => row.id === round)?.attempt.phase;
      if (!started || !("root" in started)) throw Error("The follow-up round has no native root");
      expect(typeof started.root.beganAt).toBe("number");
      // One authoritative copy, matched to the local item by the original command.
      expect(messageIds(working.rows).filter((id) => id === message)).toHaveLength(1);
      expect(nativeTurns(host, "question")).toBe(1);
      expect(net.route.inputs.items.filter((item) => item.commandId === local.commandId)).toEqual([
        expect.objectContaining({ kind: "sent" }),
        expect.objectContaining({ kind: "receipt", messageId: message }),
      ]);
      await phone.getByRole("status").filter({ hasText: "Delivered to thread" }).waitFor();
      expect(
        await phone.evaluate(
          async ({ id, path }) =>
            (await (await import(path)).pageThread.inspect()).receipts.bindings[id],
          { id: local.commandId, path: modulePath },
        ),
      ).toBe(message);
      console.info(
        JSON.stringify({
          case: 4,
          route: await net.evidence(),
          desktop: desktop.runtime,
          commandId: local.commandId,
          messageId: message,
          roundId: round,
          accepted: queued.head.through,
          working: working.head.through,
        }),
      );
    });
  }, 300000);

  test("5. Wrong identity (routed)", async () => {
    await phoneCase(async (f) => {
      const { host, phone, net } = f;
      const E = host.identity.id,
        T = host.initial.threadId;
      // The phone knows T from the right environment first, and keeps its origin and credentials.
      await openLink(phone, formatThreadLink({ environmentId: E, threadId: T }));
      await outcome(phone, "opened");
      await phoneHead(phone);
      // A second daemon with its own verified identity now answers on the same trusted origin.
      const F = await remoteEnvironment(join(f.dir, "F"), host.site.bin, net.origin);
      f.stops.push(F.close);
      expect(F.identity.id).not.toBe(E);
      const atE = net.route.received("E");
      net.route.point(F.origin, "F");
      net.route.cut();
      await openLink(phone, formatThreadLink({ environmentId: E, threadId: T }));
      const mismatch = await outcome(phone, "identityMismatch");
      expect(mismatch).toMatchObject({
        environmentId: E,
        threadId: T,
        actualEnvironmentId: F.identity.id,
      });
      // F's signed hello arrived. Nothing else was asked of it.
      const hello = await net.route.seen.until(
        (record) => record.target === "F" && record.hello?.environmentId === F.identity.id,
      );
      expect(hello.proofs).toBe(0);
      // A follow-up typed now stays on the phone, whatever the outbox is asked to do.
      await phone.getByLabel("Message", { exact: true }).fill("question");
      await phone.getByRole("button", { name: "Send", exact: true }).click();
      await phone.getByRole("status").filter({ hasText: "Queued on this device" }).waitFor();
      await phone.evaluate(async (path) => (await import(path)).pageThread.flush(), modulePath);
      const queue = await phone.evaluate(
        async (path) => (await (await import(path)).pageThread.inspect()).queue.items.length,
        modulePath,
      );
      expect(queue).toBe(1);
      const atF = net.route.received("F");
      expect(atF.hellos).toBeGreaterThanOrEqual(1);
      expect({
        proofs: atF.proofs,
        requests: atF.requests,
        clientFrames: atF.clientFrames,
      }).toEqual({
        proofs: 0,
        requests: [],
        clientFrames: 0,
      });
      // The right environment received nothing after the route changed either.
      expect(net.route.received("E")).toEqual(atE);
      expect(nativeTurns(host, "question")).toBe(0);
      console.info(
        JSON.stringify({
          case: 5,
          route: await net.evidence(),
          desktop: f.desktop.runtime,
          expected: E,
          actual: F.identity.id,
          wrongEndpoint: { proofs: atF.proofs, reads: 0, sends: 0, hellos: atF.hellos },
        }),
      );
    });
  }, 300000);
});
