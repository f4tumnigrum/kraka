// Live cases 6; exact names [
//   "Save, return and close (S-CONN-001)",
//   "Wrong SSH host key",
//   "Wrong environment (S-CONN-003)",
//   "Connection and authorization refusals",
//   "Phone returns (J-3.2, S-CLIENT-018)",
//   "Ordinary browser (S-CLIENT-039)"
// ]
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, X509Certificate } from "node:crypto";
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright";
import * as v from "valibot";
import { readInstancePublication } from "@kraka/environment";
import {
  PairingPendingSchema,
  ThreadIdSchema,
  describeHost,
  type PermissionItem,
  type RegisteredDevice,
} from "@kraka/protocol";
import type { SessionSnapshot } from "@kraka/client-runtime";
import { openDesktopProfile } from "@kraka/desktop/testing";
import { modulePath, phase, pin, snapshot } from "../../fixtures/browser/browser";
import { certificate } from "../../fixtures/shared/browser-cert";
import {
  launchBrowserProfile,
  nativeBrowserSkipReason,
} from "../../fixtures/shared/browser-selection";
import { hostRelease } from "../../fixtures/common/installed";
import { installDesktop } from "../../fixtures/desktop/installed-desktop";
import { approve, invite } from "../../fixtures/common/paired-project";
import { launchSshDesktop, type SshDesktop } from "../../fixtures/ssh/ssh-desktop";
import { sshFixture } from "../../fixtures/ssh/ssh-host";
import {
  closedPort,
  directRoute,
  door,
  remoteEnvironment,
  routeId,
  saveDesktopRoutes,
  sshRoute,
  type Door,
  type DoorRecord,
  type RemoteEnvironment,
} from "../../fixtures/ssh/ssh-route";
import { installArtifact } from "../../release/package-release";

// The six cases run only where the coordinator prepared a disposable SSH host:
//   bun tools/live/dedicated/ssh-fixture.ts up --dir "$CASE_DIR"
//   bun test tools/live/dedicated/ssh-route.live.test.ts
//   bun tools/live/dedicated/ssh-fixture.ts down --dir "$CASE_DIR"
const caseDir = process.env.CASE_DIR;
if (!caseDir) console.info("SSH route cases unselected (CASE_DIR absent)");

const settledRecord = v.object({
  kind: v.literal("settled"),
  routeId: v.string(),
  epoch: v.number(),
  result: v.picklist(["ready", "unavailable"]),
  status: v.looseObject({ kind: v.string() }),
  diagnostics: v.array(v.looseObject({ detail: v.looseObject({ stage: v.string() }) })),
  deviceSignatures: v.number(),
});
const childRecord = v.object({
  kind: v.string(),
  routeId: v.string(),
  epoch: v.number(),
  pid: v.number(),
});
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(!caseDir)("desktop SSH route", () => {
  let fixture: Awaited<ReturnType<typeof sshFixture>>;
  let work: string, prefix: string, emptyState: string, profileDir: string;
  let E: RemoteEnvironment, F: RemoteEnvironment;
  let remoteE: Door, remoteF: Door, direct: Door, phoneDoor: Door;
  let certificatePin: string;
  let registered: RegisteredDevice, second: RegisteredDevice;
  let secondProfile: string;
  let saved: ReturnType<typeof sshRoute>;
  let desktop: SshDesktop | undefined;
  let phone: BrowserContext | undefined;
  const directId = routeId("direct");
  const builds: Record<string, unknown> = {};
  const stops: Array<() => unknown> = [];

  async function launch(profile = profileDir) {
    const started = await launchSshDesktop({
      installPrefix: prefix,
      profileDir: profile,
      stateDir: emptyState,
      environmentId: E.identity.id,
      threadId: E.threadId,
      sshConfig: fixture.manifest.config,
    });
    desktop = started;
    builds.desktop = started.runtime;
    return started;
  }
  async function quit() {
    const running = desktop;
    desktop = undefined;
    await running?.quit();
  }
  /** One settled result of an epoch, read after it was published, with the SSH events before it. */
  async function settled(app: SshDesktop, routeId: string, since: number) {
    const { record, count } = await app.until({ kind: "settled", routeId }, since);
    return { result: v.parse(settledRecord, record), count };
  }
  async function child(app: SshDesktop, kind: "spawned" | "bound" | "exited", since: number) {
    const { record } = await app.until({ kind }, since);
    return { ...v.parse(childRecord, record), record };
  }
  const proofs = () => ({ E: remoteE.proofs(), F: remoteF.proofs() });
  const connections = () => ({ E: remoteE.records.length, F: remoteF.records.length });
  async function browser(name: string) {
    const context = await launchBrowserProfile(join(work, name), certificatePin);
    phone = context;
    const page = context.pages()[0] ?? (await context.newPage());
    // A phone-sized page of the ordinary browser runtime.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(phoneDoor.origin);
    return { context, page };
  }
  const cachedRows = (page: Page) =>
    page.evaluate(async (path) => {
      const thread = (await import(path)).pageThread;
      return Object.values(thread.cache.rows as Record<string, { row?: unknown }>).flatMap(
        (item) => (item.row ? [item.row] : []),
      );
    }, modulePath);

  beforeAll(async () => {
    if (!caseDir) throw Error("Missing CASE_DIR");
    // A missing manifest or endpoint fails here, before any case starts.
    fixture = await sshFixture(caseDir);
    const skip = await nativeBrowserSkipReason();
    if (skip) throw Error(skip);
    work = join(fixture.root, "cases");
    prefix = join(work, "prefix");
    emptyState = join(work, "no-local-daemon");
    profileDir = join(work, "desktop-profile");
    await mkdir(emptyState, { recursive: true, mode: 0o700 });
    const bin = await installArtifact(await hostRelease(work), prefix);
    if (process.env.CI === "true") await installDesktop(prefix);
    const tls = await certificate(work);
    certificatePin = createHash("sha256")
      .update(new X509Certificate(tls.ca).publicKey.export({ type: "spki", format: "der" }))
      .digest("base64");
    // The phone's trusted origin exists before E starts, because E admits that one browser origin.
    phoneDoor = door({ target: "http://127.0.0.1:9", tls });
    stops.push(() => phoneDoor.stop());
    E = await remoteEnvironment(join(work, "E"), bin, phoneDoor.origin);
    stops.push(E.close);
    phoneDoor.point(E.origin);
    F = await remoteEnvironment(join(work, "F"), bin);
    stops.push(F.close);
    // The SSH route ends at this loopback door on the remote side. It counts what reaches E and F.
    remoteF = door({ target: F.origin });
    stops.push(() => remoteF.stop());
    remoteE = door({ target: E.origin });
    stops.push(() => remoteE.stop());
    direct = door({ target: E.origin });
    stops.push(() => direct.stop());
    saved = sshRoute(E.identity.id, "ssh", remoteE.port);
    const registration = await E.pairProfile(profileDir);
    if (registration.kind !== "registered") throw Error("Desktop pairing did not complete");
    registered = registration;
    await saveDesktopRoutes(
      profileDir,
      E,
      [directRoute(E.identity.id, "direct", direct.origin)],
      [],
    );
    // A second desktop with its own key. It reads T in the first case and is revoked in the fourth.
    secondProfile = join(work, "second-profile");
    const other = await E.pairProfile(secondProfile);
    if (other.kind !== "registered") throw Error("Second desktop pairing did not complete");
    second = other;
    await saveDesktopRoutes(
      secondProfile,
      E,
      [directRoute(E.identity.id, "direct", direct.origin)],
      [saved],
    );
    Object.assign(builds, {
      image: fixture.manifest.image,
      os: fixture.manifest.os,
      build: fixture.manifest.build,
      ssh: fixture.manifest.ssh,
      sshd: fixture.manifest.sshd,
      bun: Bun.version,
      browser: process.env.KRAKA_BROWSER ?? "chrome",
    });
  }, 300000);

  afterAll(async () => {
    console.info("SSH route fixture builds " + JSON.stringify(builds));
    const errors: unknown[] = [];
    for (const stop of [quit, () => phone?.close(), ...stops.reverse()])
      try {
        await stop();
      } catch (error) {
        errors.push(error);
      }
    if (errors.length) throw new AggregateError(errors, "SSH route fixture teardown");
  }, 120000);

  test("Save, return and close (S-CONN-001)", async () => {
    // A paired desktop opens T on the direct route.
    let app = await launch();
    expect(await app.connect(directId)).toBe("ready");
    const first = await app.installed();
    expect(first).toMatchObject({
      environmentId: E.identity.id,
      threadId: E.threadId,
      deviceId: registered.deviceId,
    });
    expect(
      first.rows.some((row) => row.objectType === "thread" && row.value.id === E.threadId),
    ).toBe(true);
    await quit();

    // Both routes are saved, and they survive the restart with their order, profile reference and pin.
    await saveDesktopRoutes(profileDir, E, [], [saved]);
    const profile = await openDesktopProfile(profileDir, E.identity.id, E.threadId);
    try {
      expect(await profile.route(saved.route.id)).toEqual(saved.route);
      expect(await profile.sshProfile(saved.route.id)).toEqual(saved.profile);
      expect((await profile.route(directId))?.endpoint).toBe(direct.origin);
      expect(profile.registration.identity).toEqual(E.identity);
    } finally {
      profile.close();
    }
    app = await launch();
    // The old direct listener is gone, so that route is refused and the SSH route has to carry T.
    const directPort = direct.port;
    await direct.stop();
    const before = { proofs: proofs(), mark: await app.count() };
    expect(await app.connect(directId)).toBe("unavailable");
    expect(await app.connect(saved.route.id)).toBe("ready");
    const spawned = await child(app, "spawned", before.mark);
    const bound = await child(app, "bound", before.mark);
    const { result } = await settled(app, saved.route.id, before.mark);
    expect(result).toMatchObject({ result: "ready", status: { kind: "reachable" } });
    expect(result.epoch).toBe(spawned.epoch);
    expect(bound.pid).toBe(spawned.pid);
    const localPort = v.parse(v.number(), bound.record.localPort);
    expect([remoteE.port, directPort, fixture.manifest.port]).not.toContain(localPort);
    // The owned child forwards one loopback port to the remote daemon's loopback and nothing else.
    const command = Bun.spawnSync(["ps", "-o", "args=", "-p", String(spawned.pid)])
      .stdout.toString()
      .trim();
    expect(command).toContain(`-L 127.0.0.1:${localPort}:127.0.0.1:${remoteE.port}`);
    expect(command).toContain("StrictHostKeyChecking=yes");
    expect(command.endsWith(" -- " + fixture.manifest.hostAlias)).toBe(true);

    // E is read from this connection's verified hello and first configuration, and T keeps its ID.
    const returned = await app.installed([first.connectionId]);
    expect(returned).toMatchObject({
      environmentId: E.identity.id,
      threadId: E.threadId,
      deviceId: registered.deviceId,
      after: first.head,
    });
    expect(
      returned.rows.some((row) => row.objectType === "thread" && row.value.id === E.threadId),
    ).toBe(true);
    const carried = remoteE.records.find(
      (record) => record.hello?.connectionId === returned.connectionId,
    );
    expect(carried).toMatchObject({
      hello: { environmentId: E.identity.id },
      proofs: 1,
      deviceId: registered.deviceId,
    });
    expect(proofs()).toEqual({ E: before.proofs.E + 1, F: before.proofs.F });
    expect(result.deviceSignatures).toBeGreaterThanOrEqual(1);

    // Only the forward closes: its child exits, and the remote daemon keeps its instance.
    await quit();
    expect(alive(spawned.pid)).toBe(false);
    expect(alive(E.publication.pid)).toBe(true);
    expect(await readInstancePublication(E.site.state)).toEqual(E.publication);

    // With the direct listener restored, a second device still reads T on that same instance.
    direct = door({ target: E.origin, port: directPort });
    stops.push(() => direct.stop());
    const other = await launch(secondProfile);
    const reached = direct.records.length;
    expect(await other.connect(directId)).toBe("ready");
    const read = await other.installed();
    expect(read).toMatchObject({
      environmentId: E.identity.id,
      threadId: E.threadId,
      deviceId: second.deviceId,
    });
    expect(second.deviceId).not.toBe(registered.deviceId);
    expect(
      read.rows.some((row) => row.objectType === "thread" && row.value.id === E.threadId),
    ).toBe(true);
    expect(direct.records.slice(reached)).toContainEqual(
      expect.objectContaining({
        hello: expect.objectContaining({ environmentId: E.identity.id }),
        proofs: 1,
        deviceId: second.deviceId,
      }),
    );
    await quit();
    expect((await readInstancePublication(E.site.state))?.instanceId).toBe(
      E.publication.instanceId,
    );
  }, 180000);

  test("Wrong SSH host key", async () => {
    // A fresh known_hosts pins the original key. The same endpoint then presents another key.
    await fixture.pinOriginal();
    await fixture.restart("rotated");
    try {
      const app = await launch();
      const before = { proofs: proofs(), connections: connections(), mark: await app.count() };
      expect(await app.connect(saved.route.id)).toBe("unavailable");
      const spawned = await child(app, "spawned", before.mark);
      const exited = await child(app, "exited", before.mark);
      const { result, count } = await settled(app, saved.route.id, before.mark);
      expect(exited.pid).toBe(spawned.pid);
      expect(result).toMatchObject({
        result: "unavailable",
        epoch: spawned.epoch,
        status: { kind: "unavailable", reason: "noResponse" },
        diagnostics: [
          {
            routeId: saved.route.id,
            environmentId: E.identity.id,
            detail: { stage: "sshHostKey", reason: "keyChanged" },
          },
        ],
        deviceSignatures: 0,
      });
      // SSH stopped at the key: one child, no listener, no business connection and no proof.
      expect(count - before.mark).toBe(3);
      expect(proofs()).toEqual(before.proofs);
      expect(connections()).toEqual(before.connections);
      expect(alive(spawned.pid)).toBe(false);
    } finally {
      await quit();
      await fixture.restart("original");
    }
  }, 120000);

  test("Wrong environment (S-CONN-003)", async () => {
    // The SSH host is the verified one. Its remote port now leads to F, and the desktop pin stays E.
    remoteE.point(remoteF.origin);
    try {
      const app = await launch();
      const before = {
        proofs: proofs(),
        reachedF: remoteF.records.length,
        mark: await app.count(),
      };
      expect(await app.connect(saved.route.id)).toBe("unavailable");
      const bound = await child(app, "bound", before.mark);
      const { result } = await settled(app, saved.route.id, before.mark);
      expect(result).toMatchObject({
        result: "unavailable",
        epoch: bound.epoch,
        status: {
          kind: "unavailable",
          reason: { kind: "wrongEnvironment", actualEnvironmentId: F.identity.id },
        },
        deviceSignatures: 0,
      });
      // F answered with its own valid hello and received no device proof.
      const answered = remoteF.records.slice(before.reachedF);
      expect(answered).toHaveLength(1);
      expect(answered[0]).toMatchObject({ hello: { environmentId: F.identity.id }, proofs: 0 });
      expect(proofs()).toEqual(before.proofs);
    } finally {
      await quit();
      remoteE.point(E.origin);
    }
  }, 120000);

  test("Connection and authorization refusals", async () => {
    // An explicit TCP refusal: the remote port's listener closed before the route was saved.
    const refused = sshRoute(E.identity.id, "ssh-refused", closedPort());
    await saveDesktopRoutes(profileDir, E, [], [refused]);
    let app = await launch();
    let before = { proofs: proofs(), mark: await app.count() };
    expect(await app.connect(refused.route.id)).toBe("unavailable");
    await child(app, "bound", before.mark);
    const tcp = await settled(app, refused.route.id, before.mark);
    expect(tcp.result).toMatchObject({
      result: "unavailable",
      status: { kind: "unavailable", reason: "connectionRefused" },
      deviceSignatures: 0,
    });
    expect(proofs()).toEqual(before.proofs);
    await quit();

    // The separately registered desktop is revoked. The pinned daemon is reachable and rejects its key.
    await E.revoke(second);
    app = await launch(secondProfile);
    before = { proofs: proofs(), mark: await app.count() };
    const rejections: Array<{ epoch: number; pid: number; port: unknown }> = [];
    for (let round = 0; round < 2; round++) {
      const mark = await app.count();
      const reached = remoteE.records.length;
      expect(await app.connect(saved.route.id)).toBe("unavailable");
      const bound = await child(app, "bound", mark);
      const { result } = await settled(app, saved.route.id, mark);
      expect(result).toMatchObject({
        result: "unavailable",
        epoch: bound.epoch,
        status: {
          kind: "unavailable",
          reason: { kind: "authenticationRejected", reason: "revokedKey" },
        },
      });
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ detail: { stage: "authentication", reason: "revokedKey" } }),
      );
      const session: DoorRecord[] = remoteE.records.slice(reached);
      expect(session).toHaveLength(1);
      expect(session[0]).toMatchObject({
        hello: { environmentId: E.identity.id },
        proofs: 1,
        deviceId: second.deviceId,
        rejected: "revokedKey",
      });
      rejections.push({ epoch: bound.epoch, pid: bound.pid, port: bound.record.localPort });
    }
    // A new tunnel, port and epoch do not revive the registration.
    expect(rejections[1]?.epoch).toBeGreaterThan(rejections[0]?.epoch ?? Infinity);
    expect(rejections[1]?.pid).not.toBe(rejections[0]?.pid);
    console.info("Revoked registration through two tunnels " + JSON.stringify(rejections));
    await quit();
  }, 180000);

  test("Phone returns (J-3.2, S-CLIENT-018)", async () => {
    const selected: PermissionItem[] = ["thread.view", "thread.reply"];
    const { context, page } = await browser("phone");
    const start = phoneDoor.records.length;
    // The phone pairs once, on its trusted same-origin HTTPS route, with its own key.
    await pin(page, E.identity);
    await page.getByLabel("Project ID").fill(E.projectId);
    await page.getByLabel("Invite ID").fill(await invite(E.owner, E.projectId));
    for (const right of selected) await page.getByLabel(right, { exact: true }).check();
    await page.getByRole("button", { name: "Request pairing" }).click();
    await page.locator("#application").waitFor();
    const pending = v.parse(
      PairingPendingSchema,
      await page.evaluate(async (path) => (await import(path)).pagePairing, modulePath),
    );
    await approve(E.owner, pending);
    const paired = await phase(page, "sendable");
    if (paired.phase !== "sendable") throw Error("Phone not configured");
    expect(paired.configuration.environment.id).toBe(E.identity.id);
    expect(new Set([pending.deviceId, registered.deviceId, E.ownerKey.deviceId]).size).toBe(3);
    const granted = await page.evaluate(
      async ({ id, path }) => {
        const host = await import(path);
        return (
          await host
            .createBrowserCredentials({
              origin: Reflect.get(globalThis, "location").origin,
              environmentId: id,
            })
            .discover(id)
        ).registration.permissions;
      },
      { id: E.identity.id, path: modulePath },
    );
    expect(granted).toEqual(selected);
    await page.getByLabel("Thread ID").fill(E.threadId);
    await page.getByRole("button", { name: "Open thread" }).click();
    await page.getByText("Thread up to date", { exact: true }).waitFor();
    const rows = await cachedRows(page);
    const hasThread = (list: unknown[]) =>
      list.some(
        (row) =>
          v.is(
            v.object({ objectType: v.literal("thread"), value: v.object({ id: ThreadIdSchema }) }),
            row,
          ) && row.value.id === E.threadId,
      );
    expect(hasThread(rows)).toBe(true);

    // The existing device reconnects. It signs a fresh challenge and no new pairing happens.
    await page.reload();
    const returned = await phase(page, "sendable");
    if (returned.phase !== "sendable") throw Error("Phone did not return");
    expect(returned.connectionId).not.toBe(paired.connectionId);
    expect(returned.configuration.environment.id).toBe(E.identity.id);
    const proved = phoneDoor.records.slice(start).filter((record) => record.proofs > 0);
    const original = proved.find((record) => record.hello?.connectionId === paired.connectionId);
    const fresh = proved.find((record) => record.hello?.connectionId === returned.connectionId);
    expect(original).toMatchObject({ proofs: 1, deviceId: pending.deviceId });
    expect(fresh).toMatchObject({ proofs: 1, deviceId: pending.deviceId });
    expect(fresh?.hello?.challengeId).not.toBe(original?.hello?.challengeId);
    await context.close();
    phone = undefined;

    // A copy of that profile holds cached T and no record of a host exit or sleep.
    await cp(join(work, "phone"), join(work, "phone-copy"), { recursive: true });
    phoneDoor.hold();
    phoneDoor.cut();
    try {
      const copy = await browser("phone-copy");
      // The page still loads. Its business connection gets no reply until the identity probe expires.
      await copy.page
        .locator("output")
        .filter({ hasText: "noResponse" })
        .waitFor({ timeout: 20000 });
      const state: SessionSnapshot = await snapshot(copy.page);
      expect(state).toMatchObject({
        phase: "failed",
        failure: { stage: "route", reason: "noResponse" },
      });
      await copy.page.getByLabel("Thread ID").fill(E.threadId);
      await copy.page.getByRole("button", { name: "Open thread" }).click();
      await copy.page.getByLabel("Message", { exact: true }).waitFor();
      expect(hasThread(await cachedRows(copy.page))).toBe(true);
      // No reply is not evidence of an exit: nothing trusted says that the host stopped.
      expect(JSON.stringify(state)).not.toContain("stopped");
      expect(describeHost(null, null)).toEqual({ kind: "unknown", lastObservedAt: null });
      expect(alive(E.publication.pid)).toBe(true);
      await copy.context.close();
      phone = undefined;
    } finally {
      phoneDoor.release();
    }
  }, 180000);

  test("Ordinary browser (S-CLIENT-039)", async () => {
    const app = await launch();
    const mark = await app.count();
    const { context, page } = await browser("ordinary");
    await pin(page, E.identity);
    // The ordinary runtime has no desktop bridge. Selecting the saved SSH route settles locally.
    const outcome = await page.evaluate(
      async ({ path, route, environmentId }) => {
        const host = await import(path);
        await host.addBrowserRoute(environmentId, route);
        return {
          bridge: "desktop" in globalThis,
          result: await host.openBrowserSavedRoute({ environmentId, routeId: route.id }),
          session: host.pageSession.snapshot().phase,
        };
      },
      { path: modulePath, route: saved.route, environmentId: E.identity.id },
    );
    expect(outcome).toEqual({
      bridge: false,
      result: { kind: "unsupported", environmentId: E.identity.id, routeId: saved.route.id },
      session: "helloVerified",
    });
    // The result names the route only: no forward address, alias or key reached the page.
    const text = JSON.stringify(outcome.result);
    for (const secret of ["127.0.0.1", fixture.manifest.hostAlias, "SHA256", String(remoteE.port)])
      expect(text).not.toContain(secret);
    // The main process started no SSH child for it.
    expect(await app.count()).toBe(mark);
    await context.close();
    phone = undefined;
    await quit();
  }, 120000);
});
