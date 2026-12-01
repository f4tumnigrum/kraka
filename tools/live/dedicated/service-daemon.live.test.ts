// Live cases 4; exact names [
//   "Desktop's last window",
//   "Desktop quit with two owners",
//   "Broken registration",
//   "Competing launch"
// ]
import { readFile, writeFile, rm } from "node:fs/promises";
import { beforeAll, beforeEach, afterEach, afterAll, describe, test, expect } from "bun:test";
import { dirname, join } from "node:path";
import { readInstancePublication, InstancePublicationSchema } from "@kraka/environment";
import * as v from "valibot";
import { down, manifest, windowsFixture, caseNames, specFor } from "./service-fixture";
import { nativeService } from "@kraka/daemon/testing";
import { launchInstalledDesktop } from "../../fixtures/desktop/installed-desktop";
import { seed, phoneProfile, phoneRead, onlineRead } from "../../fixtures/service/service-client";
import { installedFollow } from "../../fixtures/desktop/handoff-host";
import { waitForServiceReady } from "../../fixtures/service/service-ready";

const dir = process.env.CASE_DIR;
if (!dir) console.info("Native service cases unselected (CASE_DIR absent)");
describe.skipIf(!dir)("native service", () => {
  let f: Awaited<ReturnType<typeof manifest>>, service: Awaited<ReturnType<typeof seed>>;
  const cli = async (...args: string[]) => {
    const proc = Bun.spawn([f.executable, ...args], {
      env: { ...process.env, KRAKA_CLIENT_DIR: service.site.client },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, text, err] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    if (code !== 0) throw Error("Installed CLI failed: " + err + " " + text);
    return JSON.parse(text);
  };
  const status = () => cli("service", "status", "--state-dir", f.spec.stateDirectory, "--json");
  async function installed(action: "install" | "repair") {
    let serviceError = "";
    const change = await cli(
      "service",
      action,
      "--state-dir",
      service.site.state,
      ...(action === "install" && process.platform === "win32"
        ? ["--credential-file", join(f.root, "credential.xml")]
        : []),
    );
    let ready: Awaited<ReturnType<typeof waitForServiceReady>>;
    try {
      ready = await waitForServiceReady({
        stateDirectory: service.site.state,
        clientDirectory: service.site.client,
        identity: service.identity,
        principal: service.principal,
        expectedVersion: "0.1.0",
      });
    } catch (error) {
      serviceError = await readFile(join(service.site.state, "service-stderr.log"), "utf8").catch(
        () => serviceError,
      );
      const startupTiming = serviceError
        .split("\n")
        .reverse()
        .find((line) => line.startsWith("Writer startup timing "));
      throw Error(
        "Service writer did not reach signed readiness " +
          JSON.stringify({
            error: String(error),
            serviceError,
            startupTiming,
            manager: await nativeService(f.spec).inspect(),
          }),
      );
    }
    const startupLog = await readFile(join(service.site.state, "service-stderr.log"), "utf8").catch(
      () => "",
    );
    const startupTiming = startupLog
      .split("\n")
      .filter((line) => line.startsWith("Writer startup timing "));
    console.info(
      "Native service writer startup timings",
      JSON.stringify({ action, instanceId: ready.publication.instanceId, startupTiming }),
    );
    try {
      expect(ready.configuration.description?.owner).toBe("service");
      expect(ready.configuration.upgrade?.activeVersion).toBe("0.1.0");
      const current = await status();
      if (current.state !== "running")
        console.info(
          "Service registration readiness diagnostic",
          JSON.stringify({
            status: current,
            publication: ready.publication,
            manager: await nativeService(f.spec).inspect(),
            configuration: ready.configuration,
          }),
        );
      expect(current).toMatchObject({
        owner: "service",
        state: "running",
        environmentId: service.identity.id,
        executableVersion: "0.1.0",
      });
      expect(current.pid).toBe(ready.publication.pid);
      expect(current.routes).toHaveLength(1);
      return { current, change };
    } catch (error) {
      serviceError = await readFile(join(service.site.state, "service-stderr.log"), "utf8").catch(
        () => serviceError,
      );
      const startupTiming = serviceError
        .split("\n")
        .reverse()
        .find((line) => line.startsWith("Writer startup timing "));
      throw Error(
        "Service status did not confirm its signed writer " +
          JSON.stringify({
            error: String(error),
            serviceError,
            startupTiming,
            publication: ready.publication,
            configuration: ready.configuration,
            manager: await nativeService(f.spec).inspect(),
          }),
      );
    }
  }
  beforeAll(async () => {
    f = await manifest(dir ?? "");
  }, 30000);
  let caseNumber = 0;
  beforeEach(async () => {
    caseNumber++;
    f.spec = specFor(f.root, caseNumber);
    await writeFile(join(f.root, "case"), String(caseNumber));
    service = await seed(dirname(f.spec.stateDirectory), f.executable);
    if (process.platform === "win32") windowsFixture("claim", f.root, f.id);
  }, 60000);
  afterEach(async () => {
    if (!f) return;
    try {
      await nativeService(f.spec).remove();
    } finally {
      if (process.platform === "win32") {
        const file = join(f.spec.stateDirectory, "scm-events.jsonl");
        if (await Bun.file(file).exists())
          console.info("Windows SCM evidence", await readFile(file, "utf8"));
      }
    }
    await rm(dirname(f.spec.stateDirectory), { recursive: true, force: true });
  }, 60000);
  afterAll(async () => {
    if (f) await down(f.root);
  }, 60000);

  async function desktops(
    name: string,
    body: (
      phone: Awaited<ReturnType<typeof phoneProfile>>,
      desktop: Awaited<ReturnType<typeof launchInstalledDesktop>>,
      local: Awaited<ReturnType<typeof seed>>,
      initial: Awaited<ReturnType<typeof phoneRead>>,
    ) => Promise<void>,
  ) {
    const root = join(f.root, name),
      local = await seed(root, f.executable);
    const desktop = await launchInstalledDesktop({
      installPrefix: f.spec.root,
      profileDir: local.site.client,
      stateDir: local.site.state,
      environmentId: local.identity.id,
      threadId: local.threadId,
      startOwned: true,
    });
    try {
      const phone = await phoneProfile(root, f.spec.root);
      try {
        const initial = await phoneRead(phone.page, local);
        expect(initial.owner).toBe("desktop");
        await body(phone, desktop, local, initial);
      } finally {
        await phone.close();
      }
    } finally {
      await desktop.quit();
    }
  }
  async function closeObservation(page: Awaited<ReturnType<typeof phoneProfile>>["page"]) {
    await page.evaluate(async () => {
      const path = "/assets/browser-host.js",
        t = (await import(path)).pageThread;
      Reflect.set(
        globalThis,
        "oldSessionClosed",
        new Promise<void>((resolve) => {
          const off = t.subscribe(() => {
            if (!t.current) {
              off();
              resolve();
            }
          });
        }),
      );
    });
  }
  test(caseNames[0], async () => {
    await desktops("window", async (phone, desktop, local, initial) => {
      await closeObservation(phone.page);
      await desktop.closeViewer();
      if (process.platform === "darwin") {
        const read = await onlineRead(phone.page);
        expect(read.result?.threadId).toBe(local.threadId);
        expect(read.connection).toBe(initial.connection);
      } else {
        await desktop.quit();
        await phone.page.evaluate(() => Reflect.get(globalThis, "oldSessionClosed"));
        expect((await onlineRead(phone.page)).result).toBeNull();
        expect(await readInstancePublication(local.site.state)).toBeNull();
      }
    });
  }, 120000);
  test(caseNames[1], async () => {
    const { current } = await installed("install");
    await desktops("quit", async (phone, desktop, local) => {
      expect(local.identity.id).not.toBe(service.identity.id);
      const observer = installedFollow(service.site, service.threadId);
      try {
        expect((await observer.at(() => true)).environmentId).toBe(service.identity.id);
      } finally {
        await observer.close();
      }
      // The two pages share the phone profile. Keep the first session open through app quit.
      const second = await phone.newPage();
      try {
        const online = await phoneRead(second, service);
        expect(online.owner).toBe("service");
        await closeObservation(phone.page);
        await desktop.quit();
        await phone.page.evaluate(() => Reflect.get(globalThis, "oldSessionClosed"));
        expect((await onlineRead(phone.page)).result).toBeNull();
        expect((await onlineRead(second)).result?.threadId).toBe(service.threadId);
        expect(await status()).toMatchObject({
          pid: current.pid,
          instanceId: current.instanceId,
          owner: "service",
        });
      } finally {
        await second.close();
      }
    });
  }, 120000);
  test(caseNames[2], async () => {
    const manager = nativeService(f.spec);
    const before = await installed("install");
    await manager.damage();
    expect(await status()).toMatchObject({ state: "broken", reason: "registrationMismatch" });
    const once = await installed("repair"),
      twice = await installed("repair");
    expect(once.change.registration ?? once.change.result).toBe("repaired");
    expect(twice.change.result).toBe("unchanged");
    expect(twice.current.executable).toBe(before.current.executable);
    const reader = installedFollow(service.site, service.threadId);
    try {
      expect((await reader.at(() => true)).environmentId).toBe(service.identity.id);
    } finally {
      await reader.close();
    }
  }, 120000);
  test(caseNames[3], async () => {
    const { current } = await installed("install");
    const duplicate =
      process.platform === "win32"
        ? JSON.parse(windowsFixture("duplicate", f.root, f.id, f.executable))
        : await cli("start", "--state-dir", service.site.state);
    const instance = v.parse(
      v.object({ kind: v.literal("existingInstance"), publication: InstancePublicationSchema }),
      duplicate,
    ).publication;
    expect(instance).toMatchObject({
      instanceId: current.instanceId,
      pid: current.pid,
      environmentId: service.identity.id,
    });
    const reader = installedFollow(service.site, service.threadId);
    try {
      expect((await reader.at(() => true)).threadId).toBe(service.threadId);
    } finally {
      await reader.close();
    }
    expect(await status()).toMatchObject({ pid: instance.pid, instanceId: instance.instanceId });
    const timeline = (await readFile(join(service.site.state, "writer-events.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) =>
        v.parse(
          v.object({ kind: v.string(), instanceId: v.string(), pid: v.number() }),
          JSON.parse(line),
        ),
      );
    for (const kind of ["acquired", "published"]) {
      expect(timeline.filter((event) => event.kind === kind)).toEqual([
        { kind, instanceId: current.instanceId, pid: current.pid },
      ]);
    }
  }, 120000);
});
