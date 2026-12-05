import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import * as v from "valibot";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import {
  SshHostAliasSchema,
  SshProfileSchema,
  SshUserSchema,
  type DesktopAddProblem,
  type DesktopAddStep,
  type EnvironmentId,
  type EnvironmentIdentity,
  type SshProfile,
} from "@kraka/protocol";
import type { SshDestination } from "@kraka/interface-core";
import type { Pairing } from "./machine-pairing";
import type { LocalRelease, RemoteSystem, SshRemote } from "./ssh-remote";
import type { TunnelOpen } from "./ssh-tunnel";

export interface LocalSystem {
  readonly os: NodeJS.Platform;
  readonly arch: string;
  readonly libc: "glibc" | "musl" | null;
}

export interface SshAdditionInput {
  readonly destination: SshDestination;
  readonly remote: SshRemote;
  readonly local: LocalSystem;
  readonly release: () => Promise<LocalRelease | null>;
  readonly known: (environmentId: EnvironmentId) => boolean;
  readonly tunnel: (profile: SshProfile) => Promise<TunnelOpen>;
  readonly closeTunnel: () => Promise<void>;
  readonly pair: Pairing;
  readonly adopt: (identity: EnvironmentIdentity, profile: SshProfile) => Promise<string>;
  readonly report: (step: DesktopAddStep) => void;
  readonly pendingEveryMs?: number;
  readonly pendingTries?: number;
}

export interface SshAddition {
  readonly approve: () => Promise<boolean>;
  readonly cancel: () => void;
}

export function localSystem(): LocalSystem {
  const header =
    process.platform === "linux"
      ? (process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header
      : null;
  return {
    os: process.platform,
    arch: process.arch,
    libc: header === null ? null : header?.glibcVersionRuntime ? "glibc" : "musl",
  };
}

export async function installedRelease(prefix: string): Promise<LocalRelease> {
  const release = await readActiveRelease(prefix);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(release.executable)) hash.update(chunk as Buffer);
  return { version: release.version, digest: hash.digest("hex"), directory: release.directory };
}

export function sshProfileOf(
  destination: SshDestination,
  environmentId: EnvironmentId,
  remotePort: number,
): SshProfile | null {
  const host = v.safeParse(SshHostAliasSchema, destination.host);
  if (!host.success) return null;
  if (destination.user !== null && !v.is(SshUserSchema, destination.user)) return null;
  const reference = `ssh-${createHash("sha256")
    .update(JSON.stringify([environmentId, destination.user, destination.host, destination.port]))
    .digest("hex")
    .slice(0, 24)}`;
  const parsed = v.safeParse(SshProfileSchema, {
    reference,
    environmentId,
    hostAlias: host.output,
    remotePort,
    ...(destination.user === null ? {} : { user: destination.user }),
    ...(destination.port === null ? {} : { port: destination.port }),
  });
  return parsed.success ? parsed.output : null;
}

export function copiesTo(local: LocalSystem, remote: RemoteSystem): boolean {
  return (
    remote.os !== null &&
    remote.os === local.os &&
    remote.arch === local.arch &&
    (remote.os !== "linux" || remote.libc === local.libc)
  );
}

export function startSshAddition(input: SshAdditionInput): SshAddition {
  const everyMs = input.pendingEveryMs ?? 1_000;
  const tries = input.pendingTries ?? 60;
  let done = false;
  let cancelPairing: (() => void) | null = null;
  let code: string | null = null;
  let requestId: string | null = null;
  let remoteCode: string | null = null;
  let approving = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const finish = (step: DesktopAddStep) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cancelPairing?.();
    void input.closeTunnel().catch(() => undefined);
    input.report(step);
  };
  const fail = (problem: DesktopAddProblem, detail: string | null = null) =>
    finish({ kind: "failed", problem, detail });
  const comparing = () => {
    if (done || code === null) return;
    input.report({
      kind: "confirming",
      code,
      label: null,
      remote: { code: remoteCode, approving },
    });
  };

  const readPending = (inviteId: string, left: number) => {
    if (done || remoteCode !== null || left <= 0) return;
    void input.remote.pending().then((found) => {
      if (done || remoteCode !== null) return;
      if (found.ok) {
        const mine = found.value.find(
          (each) => each.waiting && each.inviteId === inviteId && each.requestId === requestId,
        );
        if (mine) {
          remoteCode = mine.code;
          comparing();
          return;
        }
      }
      timer = setTimeout(() => readPending(inviteId, left - 1), everyMs);
    });
  };

  async function run() {
    input.report({ kind: "preparing", stage: "checking" });
    const probed = await input.remote.probe();
    if (done) return;
    if (!probed.ok) return fail(probed.problem, probed.detail);
    const system = probed.value;
    if (system.launcher === null) {
      if (!copiesTo(input.local, system)) return fail("install", system.system);
      const release = await input.release().catch(() => null);
      if (done) return;
      if (release === null) return fail("install", system.system);
      input.report({ kind: "preparing", stage: "installing" });
      const installed = await input.remote.install(release);
      if (done) return;
      if (!installed.ok) return fail(installed.problem, installed.detail);
    }
    input.report({ kind: "preparing", stage: "starting" });
    const host = await input.remote.ensure();
    if (done) return;
    if (!host.ok) return fail(host.problem, host.detail);
    if (input.known(host.value.environmentId)) return fail("known");
    input.report({ kind: "preparing", stage: "inviting" });
    const invite = await input.remote.invite();
    if (done) return;
    if (!invite.ok) return fail(invite.problem, invite.detail);
    if (invite.value.identity.id !== host.value.environmentId) return fail("mismatch");
    const profile = sshProfileOf(input.destination, host.value.environmentId, host.value.port);
    if (profile === null) return fail("malformed");
    input.report({ kind: "preparing", stage: "forwarding" });
    const opened = await input.tunnel(profile);
    if (done) return;
    if (opened.kind !== "ready") return fail(opened.problem, opened.detail);
    void opened.forward.exited.then(() => {
      if (!done) fail("unreachable");
    });
    input.report({ kind: "connecting" });
    const inviteId = invite.value.inviteId;
    cancelPairing = input.pair(
      {
        origin: opened.forward.origin,
        identity: invite.value.identity,
        projectId: null,
        inviteId,
      },
      (event) => {
        if (done) return;
        if (event.kind === "confirming") {
          code = event.code;
          requestId = event.requestId;
          comparing();
          readPending(inviteId, tries);
          return;
        }
        if (event.kind === "failed") return fail(event.problem, event.detail);
        if (event.identity.id !== host.value.environmentId) return fail("mismatch");
        void input.adopt(event.identity, profile).then(
          (machine) => finish({ kind: "added", machine, label: null }),
          () => fail("unavailable"),
        );
      },
    );
  }

  void run().catch(() => fail("other"));

  return {
    async approve() {
      if (done || approving || code === null || remoteCode === null || code !== remoteCode)
        return false;
      approving = true;
      comparing();
      const approved = await input.remote.approve(code);
      if (done) return approved.ok;
      if (!approved.ok) {
        fail(approved.problem, approved.detail);
        return false;
      }
      return true;
    },
    cancel() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cancelPairing?.();
      void input.closeTunnel().catch(() => undefined);
    },
  };
}
