import { readFile, writeFile, rm } from "node:fs/promises";
import { beforeAll, beforeEach, afterEach, afterAll, describe, test, expect } from "bun:test";
import { watch } from "node:fs";
import { dirname, join } from "node:path";
import { readInstancePublication, InstancePublicationSchema } from "@kraka/environment";
import * as v from "valibot";
import { down, manifest, windowsFixture, caseNames, specFor } from "./service-fixture";
import { nativeService } from "../packages/daemon/src/service/host";
import { launchInstalledDesktop } from "./fixtures/installed-desktop";
import { seed, phoneProfile, phoneRead, onlineRead } from "./fixtures/service-client";
import { installedFollow } from "./fixtures/handoff-host";
import { within } from "./fixtures/replay-process";
import { connectDevice } from "./fixtures/paired-project";
import { openDeviceCredentials } from "../packages/cli-client/src";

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
  async function signedConfiguration() {
    const publication = await readInstancePublication(service.site.state);
    if (!publication) throw Error("Service publication missing after its ready signal");
    const device = await openDeviceCredentials(join(service.site.client, "device.sqlite"));
    try {
      const connection = await connectDevice(
        new URL(publication.endpoint.replace(/^ws:/, "http:")).origin,
        service.identity,
        device,
        service.principal,
      );
      try {
        return { publication, configuration: connection.configuration };
      } finally {
        connection.close();
      }
    } finally {
      device.close();
    }
  }
  async function installed(action: "install" | "repair") {
    const before = await readInstancePublication(service.site.state);
    const published = Promise.withResolvers<void>();
    const watcher = watch(service.site.state, (_, name) => {
      if (name === "instance.json") published.resolve();
    });
    try {
      const change = await cli(
        "service",
        action,
        "--state-dir",
        service.site.state,
        ...(action === "install" && process.platform === "win32"
          ? ["--credential-file", join(f.root, "credential.xml")]
          : []),
      );
      const afterCommand = await readInstancePublication(service.site.state);
      if (!afterCommand || (before && afterCommand.instanceId === before.instanceId))
        await within(published.promise, 30000, "Service publication");
      const ready = await signedConfiguration();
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
      expect(current.pid).toBe((await readInstancePublication(service.site.state))?.pid);
      expect(current.routes).toHaveLength(1);
      return { current, change };
    } finally {
      watcher.close();
    }
  }
  beforeAll(async () => {
    f = await manifest(dir ?? "");
  });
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
