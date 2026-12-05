import { openHostPage } from "../browser/host-page";
import { join } from "node:path";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { _electron, type Page } from "playwright";
import * as v from "valibot";
import {
  acceptFirstInput,
  openStore,
  openWriter,
  registerProject,
  readInstancePublication,
} from "@kraka/environment";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  HostInstanceIdSchema,
  PairingPendingSchema,
} from "@kraka/protocol";
import { openAccessHost } from "@kraka/daemon/testing";
import { openDeviceCredentials } from "@kraka/cli-client";
import { ownedDirectory } from "@kraka/client-runtime/private-directory";
import { connectDevice, invite, approve } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { pin, phase, modulePath } from "../browser/browser";
import { installedDirectory } from "../common/installed";

export async function seed(root: string, bin: string) {
  const site = await installedDirectory(root, bin);
  await ownedDirectory(site.state);
  const device = await openDeviceCredentials(join(site.client, "device.sqlite"));
  try {
    const lock = await openWriter(
      site.state,
      v.parse(HostInstanceIdSchema, crypto.randomUUID()),
      performance.now() + 10000,
    );
    if (lock.kind !== "writer") throw Error("Seed must be the only writer");
    try {
      const host = await openAccessHost(site.state, {
        present: async () => true,
        approve: async () => true,
      });
      try {
        const { identity } = host;
        if (
          (await host.trusted.confirm({
            kind: "bootstrap",
            environment: identity,
            deviceId: device.deviceId,
            keyId: device.keyId,
            publicKey: device.publicKey,
          })) !== "registered"
        )
          throw Error("Fixture owner missing");
        const record = host.store.device(device.deviceId);
        if (!record) throw Error("No owner principal");
        const store = openStore(lock.lease);
        try {
          const actor = { id: record.principal.id, environmentId: identity.id, allows: () => true };
          const project = registerProject({
            transaction: store,
            actor,
            realPath: site.cwd,
            environmentId: identity.id,
            commandId: commandId(),
          });
          if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
            throw Error("Seed project unavailable");
          const projectId = project.result.project.id;
          const receipt = acceptFirstInput({
            transaction: store,
            verifiedActor: actor,
            commandId: commandId(),
            threadStart: {
              projectId,
              worktreeId: null,
              content: { text: "Original service fixture thread", references: [], attachments: [] },
            },
          });
          if (receipt.kind !== "accepted" || receipt.result.kind !== "threadStarted")
            throw Error("Seed thread unavailable");
          host.store.provisionProject(projectId);
          host.store.provisionThread(receipt.result.threadId, projectId);
          device.saveHostRegistration({
            kind: "registered",
            identity,
            deviceId: device.deviceId,
            keyId: device.keyId,
            publicKey: device.publicKey,
            ...record,
            target: { kind: "project", projectId },
            permissions: [...DEFAULT_DEVICE_PERMISSIONS],
          });
          return {
            site,
            identity,
            projectId,
            threadId: receipt.result.threadId,
            principal: record.principal,
          };
        } finally {
          store.db.close(true);
        }
      } finally {
        host.close();
      }
    } finally {
      lock.close();
    }
  } finally {
    device.close();
  }
}
export async function phoneProfile(root: string, prefix: string) {
  const appDir = join(root, "phone-host");
  await mkdir(appDir, { recursive: true });
  const script = join(appDir, "main.cjs");
  await writeFile(
    script,
    'const {app,BrowserWindow}=require("electron");let window;app.whenReady().then(()=>{window=new BrowserWindow({width:390,height:844,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});window.loadURL("about:blank")});',
  );
  const executablePath = join(
    prefix,
    "electron",
    (await readFile(join(prefix, "electron-path"), "utf8")).trim(),
  );
  const app = await _electron.launch({
    executablePath,
    args: ["--user-data-dir=" + join(root, "phone-profile"), script],
  });
  try {
    const page = await app.firstWindow();
    if ((await app.evaluate(() => process.versions.electron)) !== "45.5.0")
      throw Error("Wrong phone runtime");
    return {
      page,
      close: () => app.close(),
      async newPage() {
        const opened = app.waitForEvent("window");
        await app.evaluate(async ({ BrowserWindow }) => {
          const window = new BrowserWindow({
            width: 390,
            height: 844,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          });
          await window.loadURL("about:blank");
        });
        return opened;
      },
    };
  } catch (e) {
    await app.close();
    throw e;
  }
}
export async function phoneRead(page: Page, seeded: Awaited<ReturnType<typeof seed>>) {
  const { site, identity, projectId, threadId, principal } = seeded;
  const pub = await readInstancePublication(site.state);
  if (!pub) throw Error("Missing phone route");
  const origin = new URL(pub.endpoint.replace(/^ws/, "http")).origin;
  const key = await openDeviceCredentials(join(site.client, "device.sqlite"));
  try {
    const owner = await connectDevice(origin, identity, key, principal);
    try {
      await openHostPage(page, origin);
      await pin(page, identity);
      await page.getByLabel("Project ID").fill(projectId);
      await page.getByLabel("Invite ID").fill(await invite(owner, projectId));
      for (const right of DEFAULT_DEVICE_PERMISSIONS)
        await page.getByLabel(right, { exact: true }).check();
      await page.getByRole("button", { name: "Request pairing" }).click();
      await page.locator("#application").waitFor();
      const pending = v.parse(
        PairingPendingSchema,
        await page.evaluate(async (path) => (await import(path)).pagePairing, modulePath),
      );
      await approve(owner, pending);
      await phase(page, "sendable");
      await page.getByLabel("Thread ID").fill(threadId);
      await page.getByRole("button", { name: "Open thread" }).click();
      await page.getByText("Thread up to date", { exact: true }).waitFor();
      const record = await page.evaluate(async (path) => {
        const t = (await import(path)).pageThread;
        return {
          env: t.status.session.configuration.environment.id,
          owner: t.status.session.configuration.description?.owner,
          connection: t.status.session.connectionId,
          thread: t.status.installed.scope.threadId,
        };
      }, modulePath);
      if (record.env !== identity.id || record.thread !== threadId)
        throw Error("Phone read another thread");
      return record;
    } finally {
      owner.close();
    }
  } finally {
    key.close();
  }
}
export async function onlineRead(page: Page) {
  return page.evaluate(async (path) => {
    const t = (await import(path)).pageThread;
    return { result: await t.readCurrentHistory(), connection: t.status.session?.connectionId };
  }, modulePath);
}
