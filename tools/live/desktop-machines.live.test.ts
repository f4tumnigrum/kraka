// Live cases 7; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "7."]
import { afterAll, beforeAll, describe, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import * as v from "valibot";
import { type EnvironmentId, EnvironmentIdSchema } from "@kraka/protocol";
import { machineDirectory, registeredEnvironments } from "@kraka/desktop/testing";
import {
  buildFixtureLauncher,
  buildInterfaceDesktop,
  electronBinary,
  type FixtureDaemon,
  fixtureDaemon,
  type InterfacePlace,
  type InterfaceWindow,
  interfaceArgs,
  interfaceEnv,
  launchInterfaceWindow,
} from "../fixtures/desktop/interface-window";
import { liveCase } from "../fixtures/shared/live-report";
import {
  fixtureRelease,
  sshMachineUnavailable,
  startSshMachine,
  type SshMachine,
} from "../fixtures/ssh/ssh-machine";
import { repositoryRoot } from "../fixtures/shared/repository";
import { startWebDaemon } from "../fixtures/web/web-daemon-client";

type Say = (key: string, args?: Readonly<Record<string, string | number>>) => string;
type Second = Awaited<ReturnType<typeof startWebDaemon>>;
type Pending = { readonly requestId: string; readonly confirmationCode: string };
type Listed = {
  readonly id: string;
  readonly hostLabel: string | null;
  readonly origin: string | null;
};

let scratch = "";
let build = "";
let launcher = "";
let control = "";
let local: FixtureDaemon | undefined;
let window: InterfaceWindow | undefined;
let second: Second | undefined;
let secondPort = 0;
let ssh: SshMachine | undefined;
let sshUnavailable: string | null = null;
let say: Say = () => {
  throw Error("The interface text is not loaded");
};
const shots = process.env.KRAKA_DESKTOP_SHOTS;
const place = (): InterfacePlace => ({
  build,
  launcher,
  home: join(scratch, "home"),
  desk: join(scratch, "desk"),
  clientDir: join(scratch, "client"),
  stateDir: join(scratch, "state"),
  ...(ssh === undefined ? {} : { ssh: { config: ssh.config, knownHosts: ssh.knownHosts } }),
  daemon: { interfaceDirectory: join(build, "renderer"), control, paceMs: 0 },
});
const secondState = () => join(scratch, "second-state");

function page(): Page {
  if (!window || window.page.isClosed()) throw Error("No desktop window is open");
  return window.page;
}

function other(): Second {
  if (!second) throw Error("The second machine is not running");
  return second;
}

let otherIdentity: EnvironmentId | null = null;
let otherConversation: string | null = null;

function otherId(): EnvironmentId {
  if (otherIdentity === null) throw Error("The second machine has not started");
  return otherIdentity;
}

function otherThread(): string {
  if (otherConversation === null) throw Error("The second machine has no conversation thread");
  return otherConversation;
}

function localThread(): string {
  if (!local) throw Error("This computer's daemon is not running");
  const id = local.threads["conversation"];
  if (id === undefined) throw Error("This computer has no conversation thread");
  return id;
}

async function shot(name: string) {
  if (shots === undefined || !window || window.page.isClosed()) return;
  await window.page.screenshot({ path: join(shots, `machines-${name}.png`) });
}

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, ms = 30_000) {
  const end = Date.now() + ms;
  let value = await read();
  while (!done(value)) {
    if (Date.now() > end) throw Error(`Timed out waiting, last saw ${JSON.stringify(value)}`);
    await Bun.sleep(100);
    value = await read();
  }
  return value;
}

async function navigate(path: string) {
  await page().evaluate(
    `history.pushState(null, "", ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent("popstate"))`,
  );
}

function connected() {
  return page().locator('nav#sidebar [data-standing="connected"]').first();
}

function machineRow(id: string) {
  return page().locator(`[data-slot="machines"] [data-slot="machine"][data-machine="${id}"]`);
}

function otherRows() {
  return page().locator(`nav#sidebar [data-thread][data-machine="${otherId()}"]`);
}

function digits(text: string) {
  return text.replace(/\D/g, "");
}

async function startSecond(port?: number) {
  second = await startWebDaemon({
    interfaceDirectory: join(build, "renderer"),
    stateDir: secondState(),
    scratch: await mkdtemp(join(scratch, "second-")),
    paceMs: 0,
    ...(port === undefined ? {} : { port }),
  });
  secondPort = Number(new URL(second.origin).port);
  otherIdentity ??= v.parse(
    EnvironmentIdSchema,
    new URLSearchParams(new URL(second.pairingUrl).hash.slice(1)).get("environmentId"),
  );
  otherConversation ??= second.threads["conversation"] ?? null;
  return second;
}

function sshForwards(): number[] {
  const config = ssh?.config;
  if (config === undefined) return [];
  const table = Bun.spawnSync(["ps", "-axo", "pid=,command="], { stdout: "pipe" });
  return table.stdout
    .toString()
    .split("\n")
    .filter((line) => line.includes(config) && line.includes(" -N "))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

async function sshJson(command: string): Promise<unknown> {
  if (!ssh) throw Error("The SSH machine is not running");
  const ran = await ssh.run(`"$HOME/.kraka/bin/kraka" ${command}`);
  if (ran.code !== 0) throw Error(`${command} failed on the SSH machine: ${ran.stderr}`);
  return JSON.parse(ran.stdout);
}

async function listed(): Promise<readonly Listed[]> {
  const reply = (await page().evaluate(() =>
    (
      Reflect.get(globalThis, "kraka") as {
        work: { request(message: unknown): Promise<unknown> };
      }
    ).work.request({ machines: { kind: "watch" } }),
  )) as { readonly kind: string; readonly value?: readonly Listed[] };
  if (reply.kind !== "done" || reply.value === undefined)
    throw Error(`The machine list was refused: ${JSON.stringify(reply)}`);
  return reply.value;
}

beforeAll(async () => {
  const texts = (await import(
    join(repositoryRoot, "packages/interface-core/src/text/texts.ts")
  )) as { readonly sayIn: (language: "en" | "zh") => Say };
  scratch = await realpath(await mkdtemp(join(tmpdir(), "kraka-desktop-machines-")));
  control = join(
    process.platform === "win32" ? scratch : "/tmp",
    `kraka-fixture-${crypto.randomUUID().slice(0, 8)}.sock`,
  );
  if (shots !== undefined) await mkdir(shots, { recursive: true });
  const [built, compiled] = await Promise.all([
    buildInterfaceDesktop(join(scratch, "build")),
    buildFixtureLauncher(join(scratch, "launcher")),
  ]);
  sshUnavailable = sshMachineUnavailable();
  if (sshUnavailable === null)
    try {
      ssh = await startSshMachine(await realpath(tmpdir()));
      await fixtureRelease(scratch, "0.0.0-ssh-fixture", [
        process.execPath,
        join(repositoryRoot, "apps/daemon/src/index.ts"),
      ]);
    } catch (error) {
      sshUnavailable = error instanceof Error ? error.message : String(error);
    }
  build = built;
  launcher = compiled;
  window = await launchInterfaceWindow(place());
  local = await fixtureDaemon(control);
  await startSecond();
  const opening = (await page().evaluate(() => Reflect.get(globalThis, "kraka").open())) as {
    readonly info: { readonly language: { readonly language: string } };
  };
  say = texts.sayIn(opening.info.language.language === "zh" ? "zh" : "en");
  await connected().waitFor({ timeout: 90_000 });
}, 300_000);

let cleaning: Promise<void> | null = null;
function cleanUp() {
  cleaning ??= (async () => {
    try {
      if (window && !window.page.isClosed())
        await window.page
          .evaluate(() =>
            (
              Reflect.get(globalThis, "kraka") as { setQuit(choice: string): Promise<unknown> }
            ).setQuit("keep"),
          )
          .catch(() => undefined);
      await window?.quit();
    } finally {
      try {
        await ssh?.stop();
        await second?.stop();
        const left = local;
        await left?.shutdown();
        left?.close();
        if (left)
          for (const pid of [left.daemonPid, left.launcherPid]) {
            await until(
              () => {
                try {
                  process.kill(pid, 0);
                  return true;
                } catch {
                  return false;
                }
              },
              (alive) => !alive,
              20_000,
            ).catch(() => {
              process.kill(pid, "SIGKILL");
            });
          }
      } finally {
        await rm(control, { force: true });
        if (scratch) await rm(scratch, { recursive: true, force: true });
      }
    }
  })();
  return cleaning;
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.once(signal, () => {
    void cleanUp().finally(() => process.exit(130));
  });

afterAll(cleanUp, 90_000);

const caseOf = liveCase("desktop-machines", () => ({
  pages: window && !window.page.isClosed() ? [{ label: "window", page: window.page }] : [],
  daemon: second?.tail() ?? "",
  trail: window?.problems ?? [],
}));

describe("the desktop app with this computer and a second machine", () => {
  caseOf(
    "1. adding a machine by its invite shows the code waiting on that machine and connects once it is approved there",
    async () => {
      const invite = (await other().request("invite", { scope: "environment" })) as {
        readonly url: string;
      };
      await navigate("/settings/machines");
      await page()
        .getByRole("button", { name: say("act.mach.add") })
        .click();
      const dialog = page().getByRole("dialog");
      await dialog.getByLabel(say("say.mach.link")).fill(invite.url);
      await dialog.getByRole("button", { name: say("act.mach.continue") }).click();
      const shown = digits(
        await dialog.locator('[data-slot="pairing-code"]').first().innerText({ timeout: 30_000 }),
      );
      expect(shown).toMatch(/^\d{6}$/);
      const pending = (await until(
        () => other().request("pending") as Promise<readonly Pending[]>,
        (waiting) => waiting.length > 0,
      )) as readonly Pending[];
      expect(pending.map((each) => each.confirmationCode)).toEqual([shown]);
      await shot("1-code");
      await other().request("approve", { requestId: pending[0]?.requestId });
      await dialog.getByRole("button", { name: say("act.mach.done") }).click({ timeout: 30_000 });
      await dialog.waitFor({ state: "detached" });
      await until(
        () => machineRow(otherId()).getAttribute("data-status"),
        (status) => status === "online",
        60_000,
      );
      expect(registeredEnvironments(place().clientDir)).toContain(otherId());
      await shot("1-added");
    },
    150_000,
  );

  caseOf(
    "2. the machine's threads join the sidebar under its own id, and its row shows the label it reports and its address",
    async () => {
      const count = Object.keys(other().threads).length;
      await until(
        () => otherRows().count(),
        (rows) => rows >= count,
        60_000,
      );
      await page()
        .locator(`nav#sidebar [data-thread="${otherThread()}"][data-machine="${otherId()}"]`)
        .first()
        .waitFor({ state: "attached" });
      await page()
        .locator(`nav#sidebar [data-thread="${localThread()}"][data-machine="local"]`)
        .first()
        .waitFor({ state: "attached" });
      const entry = (await listed()).find((each) => each.id === otherId());
      expect(entry?.origin).toBe(other().origin);
      const label = entry?.hostLabel ?? null;
      expect(label).not.toBeNull();
      const row = machineRow(otherId());
      expect(await row.innerText()).toContain(label ?? "");
      expect(await row.innerText()).toContain(`127.0.0.1:${String(secondPort)}`);
      await shot("2-sidebar");
    },
    90_000,
  );

  caseOf(
    "3. a thread on the machine opens on its own route and shows its history",
    async () => {
      const row = page()
        .locator(`nav#sidebar [data-thread="${otherThread()}"][data-machine="${otherId()}"] a`)
        .first();
      await row.dispatchEvent("click");
      await page().waitForURL(`**/c/${otherId()}/${otherThread()}`);
      await page().getByText("Saved the flag color cobalt.").first().waitFor({ timeout: 30_000 });
      await shot("3-thread");
    },
    60_000,
  );

  caseOf(
    "4. a thread link for the machine opens its route in the running window",
    async () => {
      await navigate("/new");
      const launch = Bun.spawn(
        [electronBinary(), ...interfaceArgs(build, `kraka://thread/${otherId()}/${otherThread()}`)],
        { env: interfaceEnv(place()), stdin: "ignore", stdout: "ignore", stderr: "ignore" },
      );
      const code = await Promise.race([launch.exited, Bun.sleep(30_000).then(() => "running")]);
      if (code === "running") launch.kill("SIGKILL");
      expect(code).toBe(0);
      await page().waitForURL(`**/c/${otherId()}/${otherThread()}`, { timeout: 30_000 });
      await page().getByText("Saved the flag color cobalt.").first().waitFor();
    },
    60_000,
  );

  caseOf(
    "5. stopping the machine shows it offline while this computer stays connected, and it reconnects when it returns",
    async () => {
      await other().stop();
      second = undefined;
      const line = page().locator('[data-slot="machine-line"]');
      await line.waitFor({ timeout: 60_000 });
      expect(await connected().isVisible()).toBe(true);
      await shot("5-offline");
      await navigate("/settings/machines");
      await until(
        () => machineRow(otherId()).getAttribute("data-status"),
        (status) => status !== "online",
      );
      await startSecond(secondPort);
      expect(other().restarted).toBe(true);
      await until(
        () => machineRow(otherId()).getAttribute("data-status"),
        (status) => status === "online",
        90_000,
      );
      await navigate(`/c/${otherId()}/${otherThread()}`);
      await page().getByText("Saved the flag color cobalt.").first().waitFor({ timeout: 30_000 });
      expect(await page().locator('[data-slot="machine-line"]').count()).toBe(0);
      await shot("5-back");
    },
    180_000,
  );

  caseOf(
    "6. removing the machine drops its row, its threads, its registration and its stored data",
    async () => {
      await navigate("/settings/machines");
      const row = machineRow(otherId());
      await row.hover();
      await row.locator('[data-slot="machine-more"]').click();
      await page()
        .getByRole("menuitem", { name: say("act.mach.remove") })
        .click();
      await page()
        .getByRole("alertdialog")
        .or(page().getByRole("dialog"))
        .getByRole("button", { name: say("act.mach.remove") })
        .click();
      await row.waitFor({ state: "detached", timeout: 30_000 });
      await until(
        () => otherRows().count(),
        (rows) => rows === 0,
      );
      expect(registeredEnvironments(place().clientDir)).not.toContain(otherId());
      expect(existsSync(machineDirectory(place().desk, otherId()))).toBe(false);
      expect((await listed()).map((each) => each.id)).toEqual(["local"]);
      expect(await machineRow("local").count()).toBe(1);
      await shot("6-removed");
    },
    60_000,
  );

  caseOf(
    "7. adding a machine over SSH copies Kraka there, shows both codes side by side, and connects after Approve",
    async () => {
      if (sshUnavailable !== null || !ssh) {
        console.warn(`Skipping case 7, the SSH machine could not start: ${sshUnavailable ?? ""}`);
        return;
      }
      const machine = ssh;
      await navigate("/settings/machines");
      await page()
        .getByRole("button", { name: say("act.mach.add") })
        .click();
      const dialog = page().getByRole("dialog");
      await dialog.getByText(say("say.mach.way_ssh"), { exact: true }).click();
      const field = dialog.getByLabel(say("say.mach.ssh_host"));
      await field.click();
      await page()
        .locator('[data-slot="ssh-hosts"]')
        .getByText(machine.alias, { exact: true })
        .click();
      expect(await field.inputValue()).toBe(machine.alias);
      await shot("7-host");
      await dialog.getByRole("button", { name: say("act.mach.continue") }).click();
      const codes = dialog.locator('[data-slot="ssh-codes"]');
      const there = codes.locator('[data-side="there"] [data-slot="pairing-code"]');
      await there.waitFor({ timeout: 120_000 });
      const here = digits(
        await codes.locator('[data-side="here"] [data-slot="pairing-code"]').innerText(),
      );
      const remote = digits(await there.innerText());
      expect(here).toMatch(/^\d{6}$/);
      const pending = v.parse(
        v.array(v.object({ confirmationCode: v.string(), label: v.nullable(v.string()) })),
        await sshJson("device pending --json"),
      );
      expect(pending.map((each) => digits(each.confirmationCode))).toEqual([remote]);
      expect(pending[0]?.label ?? "").toStartWith("Kraka desktop on ");
      await shot("7-codes");
      if (here !== remote) throw Error("The two codes differ, so a person would not approve");
      await dialog.getByRole("button", { name: say("act.mach.approve") }).click();
      await dialog.getByRole("button", { name: say("act.mach.done") }).click({ timeout: 60_000 });
      await dialog.waitFor({ state: "detached" });
      const entry = await until(
        async () => (await listed()).find((each) => each.id !== "local" && each.origin === null),
        (found) => found !== undefined,
      );
      const id = entry?.id ?? "";
      await until(
        () => machineRow(id).getAttribute("data-status"),
        (status) => status === "online",
        90_000,
      );
      expect(await machineRow(id).innerText()).toContain(machine.alias);
      expect(sshForwards()).toHaveLength(1);
      await shot("7-added");
      const row = machineRow(id);
      await row.hover();
      await row.locator('[data-slot="machine-more"]').click();
      await page()
        .getByRole("menuitem", { name: say("act.mach.remove") })
        .click();
      await page()
        .getByRole("alertdialog")
        .or(page().getByRole("dialog"))
        .getByRole("button", { name: say("act.mach.remove") })
        .click();
      await row.waitFor({ state: "detached", timeout: 30_000 });
      await until(
        () => sshForwards().length,
        (count) => count === 0,
      );
      const devices = v.parse(
        v.array(v.object({ label: v.nullable(v.string()) })),
        await sshJson("device list --json"),
      );
      expect(devices.some((each) => (each.label ?? "").startsWith("Kraka desktop on "))).toBe(
        false,
      );
      expect(registeredEnvironments(place().clientDir)).not.toContain(id);
    },
    240_000,
  );
});
