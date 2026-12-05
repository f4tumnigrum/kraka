import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  EnvironmentIdSchema,
  PairingInviteIdSchema,
  type DesktopAddStep,
  type EnvironmentIdentity,
  type SshProfile,
} from "@kraka/protocol";
import type { InviteLink } from "@kraka/client-runtime";
import type { SshForward } from "../ssh-forward";
import type { PairingEvent } from "./machine-pairing";
import { copiesTo, sshProfileOf, startSshAddition, type LocalSystem } from "./ssh-addition";
import type { LocalRelease, Remote, RemoteSystem, SshRemote } from "./ssh-remote";

const environmentId = v.parse(EnvironmentIdSchema, "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11");
const inviteId = v.parse(PairingInviteIdSchema, "4c1f0a7e-9d3b-4f6a-8e2d-5b7c9a1d3e4f");
const requestId = "9b2e7c1d-3f4a-4b5c-8d6e-7f8091a2b3c4";
const identity: EnvironmentIdentity = {
  id: environmentId,
  publicKey: "A".repeat(87),
  keyVersion: 1,
};
const mac: LocalSystem = { os: "darwin", arch: "arm64", libc: null };
const ok = <T>(value: T): Remote<T> => ({ ok: true, value });

function system(launcher: string | null, os: RemoteSystem["os"] = "darwin"): RemoteSystem {
  return {
    system: os === "linux" ? "Linux x86_64" : "Darwin arm64",
    os,
    arch: os === "linux" ? "x64" : "arm64",
    libc: os === "linux" ? "glibc" : null,
    launcher,
    version: launcher === null ? null : "0.1.0",
  };
}

async function until(done: () => boolean, ms = 2_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw Error("Timed out");
    await Bun.sleep(2);
  }
}

function harness(
  options: {
    readonly probe?: RemoteSystem;
    readonly local?: LocalSystem;
    readonly release?: LocalRelease | null;
    readonly pending?: () => string;
    readonly known?: boolean;
    readonly tunnel?: "ready" | "hostKey";
  } = {},
) {
  const calls: string[] = [];
  const steps: DesktopAddStep[] = [];
  const pairs: { invite: InviteLink; report: (event: PairingEvent) => void }[] = [];
  const adopted: SshProfile[] = [];
  let cancelled = 0;
  let tunnelsClosed = 0;
  const exit = Promise.withResolvers<void>();
  const remote: SshRemote = {
    probe: async () => {
      calls.push("probe");
      return ok(options.probe ?? system("/home/me/.kraka/bin/kraka"));
    },
    install: async (release) => {
      calls.push(`install ${release.version}`);
      return ok("/home/me/.kraka/bin/kraka");
    },
    ensure: async () => {
      calls.push("ensure");
      return ok({ environmentId, port: 41234 });
    },
    invite: async () => {
      calls.push("invite");
      return ok({ inviteId, identity });
    },
    pending: async () => {
      calls.push("pending");
      return ok([{ inviteId, requestId, code: options.pending?.() ?? "482913", waiting: true }]);
    },
    approve: async (code) => {
      calls.push(`approve ${code}`);
      return ok(true as const);
    },
  };
  const forward = {
    origin: "http://127.0.0.1:50123",
    exited: exit.promise,
  } as unknown as SshForward;
  const addition = startSshAddition({
    destination: { user: "pi", host: "garden.lan", port: 2222 },
    remote,
    local: options.local ?? mac,
    release: async () =>
      options.release === undefined
        ? { version: "0.1.0", digest: "d".repeat(64), directory: "/prefix/releases/0.1.0" }
        : options.release,
    known: () => options.known ?? false,
    tunnel: async (profile) => {
      calls.push(`tunnel ${profile.hostAlias} ${String(profile.remotePort)}`);
      return options.tunnel === "hostKey"
        ? { kind: "failed", problem: "hostKey", detail: null }
        : { kind: "ready", forward };
    },
    closeTunnel: async () => {
      tunnelsClosed += 1;
    },
    pair: (invite, report) => {
      pairs.push({ invite, report });
      return () => {
        cancelled += 1;
      };
    },
    adopt: async (_identity, profile) => {
      adopted.push(profile);
      return environmentId;
    },
    report: (step) => {
      steps.push(step);
    },
    pendingEveryMs: 1,
    pendingTries: 5,
  });
  return {
    addition,
    calls,
    steps,
    pairs,
    adopted,
    exit,
    cancelled: () => cancelled,
    tunnelsClosed: () => tunnelsClosed,
  };
}

test("an installed machine is started, invited, tunnelled, paired and approved by the person", async () => {
  const flow = harness();
  await until(() => flow.pairs.length === 1);
  const pair = flow.pairs[0];
  if (!pair) throw Error("Not paired");
  expect(pair.invite).toEqual({
    origin: "http://127.0.0.1:50123",
    identity,
    projectId: null,
    inviteId,
  });
  expect(await flow.addition.approve()).toBe(false);
  pair.report({ kind: "confirming", code: "482913", requestId });
  await until(() => flow.steps.some((step) => step.kind === "confirming" && step.remote?.code));
  expect(flow.steps).toEqual([
    { kind: "preparing", stage: "checking" },
    { kind: "preparing", stage: "starting" },
    { kind: "preparing", stage: "inviting" },
    { kind: "preparing", stage: "forwarding" },
    { kind: "connecting" },
    { kind: "confirming", code: "482913", label: null, remote: { code: null, approving: false } },
    {
      kind: "confirming",
      code: "482913",
      label: null,
      remote: { code: "482913", approving: false },
    },
  ]);
  expect(flow.calls.filter((call) => call.startsWith("approve"))).toEqual([]);
  expect(await flow.addition.approve()).toBe(true);
  expect(flow.calls.at(-1)).toBe("approve 482913");
  expect(flow.steps.at(-1)).toEqual({
    kind: "confirming",
    code: "482913",
    label: null,
    remote: { code: "482913", approving: true },
  });
  pair.report({ kind: "added", identity, origin: "http://127.0.0.1:50123" });
  await until(() => flow.steps.at(-1)?.kind === "added");
  expect(flow.steps.at(-1)).toEqual({ kind: "added", machine: environmentId, label: null });
  expect(flow.adopted).toEqual([
    {
      reference: expect.stringMatching(/^ssh-[0-9a-f]{24}$/),
      environmentId,
      hostAlias: "garden.lan",
      remotePort: 41234,
      user: "pi",
      port: 2222,
    },
  ]);
  expect(flow.calls.slice(0, 4)).toEqual(["probe", "ensure", "invite", "tunnel garden.lan 41234"]);
  expect(flow.tunnelsClosed()).toBe(1);
});

test("codes that differ never reach approval", async () => {
  const flow = harness({ pending: () => "771204" });
  await until(() => flow.pairs.length === 1);
  flow.pairs[0]?.report({ kind: "confirming", code: "482913", requestId });
  await until(() => flow.steps.some((step) => step.kind === "confirming" && step.remote?.code));
  expect(flow.steps.at(-1)).toEqual({
    kind: "confirming",
    code: "482913",
    label: null,
    remote: { code: "771204", approving: false },
  });
  expect(await flow.addition.approve()).toBe(false);
  expect(flow.calls.some((call) => call.startsWith("approve"))).toBe(false);
  flow.addition.cancel();
  expect(flow.cancelled()).toBe(1);
  expect(flow.tunnelsClosed()).toBe(1);
});

test("an application for another request is not taken for this one", async () => {
  let reads = 0;
  const flow = harness({
    pending: () => {
      reads += 1;
      return "482913";
    },
  });
  await until(() => flow.pairs.length === 1);
  flow.pairs[0]?.report({ kind: "confirming", code: "482913", requestId: "someone-else" });
  await until(() => reads >= 5);
  await Bun.sleep(10);
  expect(flow.steps.at(-1)).toMatchObject({ remote: { code: null } });
  expect(await flow.addition.approve()).toBe(false);
  flow.addition.cancel();
});

test("a missing Kraka is copied when the systems match, and refused with the system named when not", async () => {
  const copied = harness({ probe: system(null) });
  await until(() => copied.pairs.length === 1);
  expect(copied.calls.slice(0, 3)).toEqual(["probe", "install 0.1.0", "ensure"]);
  expect(copied.steps[1]).toEqual({ kind: "preparing", stage: "installing" });
  copied.addition.cancel();
  const linux = harness({ probe: system(null, "linux") });
  await until(() => linux.steps.at(-1)?.kind === "failed");
  expect(linux.steps.at(-1)).toEqual({
    kind: "failed",
    problem: "install",
    detail: "Linux x86_64",
  });
  expect(linux.calls).toEqual(["probe"]);
  const unreleased = harness({ probe: system(null), release: null });
  await until(() => unreleased.steps.at(-1)?.kind === "failed");
  expect(unreleased.steps.at(-1)).toEqual({
    kind: "failed",
    problem: "install",
    detail: "Darwin arm64",
  });
  expect(copiesTo({ os: "linux", arch: "x64", libc: "musl" }, system(null, "linux"))).toBe(false);
  expect(copiesTo({ os: "linux", arch: "x64", libc: "glibc" }, system(null, "linux"))).toBe(true);
});

test("a known machine, a refused host key and a dropped tunnel each end the addition", async () => {
  const known = harness({ known: true });
  await until(() => known.steps.at(-1)?.kind === "failed");
  expect(known.steps.at(-1)).toEqual({ kind: "failed", problem: "known", detail: null });
  expect(known.calls).toEqual(["probe", "ensure"]);
  const key = harness({ tunnel: "hostKey" });
  await until(() => key.steps.at(-1)?.kind === "failed");
  expect(key.steps.at(-1)).toEqual({ kind: "failed", problem: "hostKey", detail: null });
  const dropped = harness();
  await until(() => dropped.pairs.length === 1);
  dropped.exit.resolve();
  await until(() => dropped.steps.at(-1)?.kind === "failed");
  expect(dropped.steps.at(-1)).toEqual({ kind: "failed", problem: "unreachable", detail: null });
  expect(dropped.cancelled()).toBe(1);
});

test("an SSH profile is built only from a plain host, user and port", () => {
  expect(
    sshProfileOf({ user: null, host: "studio", port: null }, environmentId, 4100),
  ).toMatchObject({ hostAlias: "studio", remotePort: 4100 });
  expect(sshProfileOf({ user: null, host: "-bad", port: null }, environmentId, 4100)).toBeNull();
  expect(sshProfileOf({ user: "a b", host: "studio", port: null }, environmentId, 4100)).toBeNull();
  const one = sshProfileOf({ user: "pi", host: "studio", port: 22 }, environmentId, 4100);
  const two = sshProfileOf({ user: "pi", host: "studio", port: 22 }, environmentId, 4200);
  expect(one?.reference).toBe(two?.reference ?? "");
});
