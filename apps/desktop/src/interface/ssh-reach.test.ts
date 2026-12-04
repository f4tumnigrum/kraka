import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  EnvironmentIdSchema,
  RouteIdSchema,
  type EnvironmentIdentity,
  type SshProfile,
} from "@kraka/protocol";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import type { SshCommand } from "../ssh-command";
import type { SshChild } from "../ssh-forward";
import { addRemote, readSshProfile, sshRoute } from "./machine-store";
import { sshLink } from "./ssh-reach";
import { sshTunnel } from "./ssh-tunnel";
import type { ReachStep } from "./work-reach";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

const environmentId = v.parse(EnvironmentIdSchema, "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11");
const identity: EnvironmentIdentity = {
  id: environmentId,
  publicKey: "A".repeat(87),
  keyVersion: 1,
};
const profile: SshProfile = {
  reference: "ssh-garden",
  environmentId,
  hostAlias: "garden",
  remotePort: 41234,
};

type Child = { args: readonly string[]; killed: boolean; exit(): void };

function fakeSsh(ports: number[]) {
  const children: Child[] = [];
  const launch = (args: readonly string[]): SshChild => {
    const listeners: ((line: string) => void)[] = [];
    const exited = Promise.withResolvers<void>();
    const child: Child = { args, killed: false, exit: () => exited.resolve() };
    children.push(child);
    const port = ports.shift() ?? 0;
    setTimeout(() => {
      for (const line of [
        `debug1: Local forwarding listening on 127.0.0.1 port ${String(port)}.`,
        "debug1: channel 0: new port-listener [port listener] (inactive timeout: 0)",
      ])
        for (const listener of listeners) listener(line);
    }, 1);
    return {
      pid: 9000 + children.length,
      lines: (listener) => {
        listeners.push(listener);
      },
      exited: exited.promise,
      kill() {
        child.killed = true;
        exited.resolve();
      },
    };
  };
  return { children, launch };
}

function step(): ReachStep & { reconnects: number; current: () => boolean; stale: () => void } {
  let live = true;
  const made = {
    reconnects: 0,
    current: () => live,
    stale: () => {
      live = false;
    },
    link: () => {
      throw Error("unused");
    },
    publish: () => undefined,
    synthetic: () => {
      throw Error("unused");
    },
    unpairedMs: 0,
    later: () => undefined,
    reconnect: () => {
      made.reconnects += 1;
    },
  };
  return made;
}

async function storage() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-ssh-reach-"));
  const opened = openLocalInputs(join(dir, "work.sqlite"));
  cleanup.push(async () => {
    opened.close();
    await rm(dir, { recursive: true, force: true });
  });
  await addRemote(opened.state, identity, sshRoute(profile), profile);
  return opened;
}

test("the SSH route ensures the host, tunnels to it, and asks to reconnect when the tunnel dies", async () => {
  const { state } = await storage();
  const ssh = fakeSsh([50001, 50002, 50003]);
  let port = 41234;
  const ensured: string[] = [];
  const command: SshCommand = async (script) => {
    ensured.push(script);
    return {
      code: 0,
      stdout: JSON.stringify({
        kind: "running",
        publication: { environmentId, endpoint: `http://127.0.0.1:${String(port)}` },
      }),
      stderr: "",
    };
  };
  const link = sshLink({
    environmentId,
    catalog: state,
    command: () => command,
    tunnel: sshTunnel({
      configFile: "/fixture/config",
      launch: ssh.launch,
      freePort: async () => 0,
    }),
  });
  const first = step();
  expect(await link.route(first)).toEqual({
    id: v.parse(RouteIdSchema, `${environmentId}-ssh`),
    environmentId,
    kind: "ssh",
    endpoint: "http://127.0.0.1:50001",
    status: { kind: "untested" },
  });
  expect(ssh.children[0]?.args).toContain("127.0.0.1:0:127.0.0.1:41234");
  expect(ssh.children[0]?.args.slice(0, 2)).toEqual(["-F", "/fixture/config"]);
  expect(ensured[0]).toContain("ensure --json");
  const again = step();
  expect((await link.route(again))?.endpoint).toBe("http://127.0.0.1:50001");
  expect(ssh.children).toHaveLength(1);
  first.stale();
  ssh.children[0]?.exit();
  await Bun.sleep(5);
  expect(first.reconnects).toBe(0);
  expect(again.reconnects).toBe(1);
  port = 41999;
  const later = step();
  expect((await link.route(later))?.endpoint).toBe("http://127.0.0.1:50002");
  expect(ssh.children[1]?.args).toContain("127.0.0.1:0:127.0.0.1:41999");
  expect((await readSshProfile(state, environmentId))?.remotePort).toBe(41999);
  await link.close();
  expect(ssh.children[1]?.killed).toBe(true);
  expect(await link.route(step())).toBeNull();
});

test("a host that answers as another machine, or cannot be reached, gives no route", async () => {
  const { state } = await storage();
  const ssh = fakeSsh([50001]);
  const answers = [
    {
      code: 0,
      stdout: JSON.stringify({
        kind: "running",
        publication: {
          environmentId: "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60",
          endpoint: "http://127.0.0.1:41234",
        },
      }),
      stderr: "",
    },
    { code: 255, stdout: "", stderr: "ssh: connect to host garden port 22: Operation timed out" },
  ];
  const link = sshLink({
    environmentId,
    catalog: state,
    command: () => async () => answers.shift() ?? { code: 1, stdout: "", stderr: "" },
    tunnel: sshTunnel({ configFile: null, launch: ssh.launch, freePort: async () => 0 }),
  });
  expect(await link.route(step())).toBeNull();
  expect(await link.route(step())).toBeNull();
  expect(ssh.children).toHaveLength(0);
  await link.close();
});
