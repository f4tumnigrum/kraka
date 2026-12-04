import { randomInt } from "node:crypto";
import { createInterface } from "node:readline";
import { bootstrapLocalOwner, clientDeviceFile, openDeviceCredentials } from "@kraka/cli-client";
import {
  measureWriterStartup,
  type WriterStartupMark,
  createPairingInvite,
  persistBootReport,
  type DirectoryWriter,
  type EnvironmentStore,
  type ExecutorFamily,
  readDatabaseHeader,
  registerProject,
  upgradeView,
} from "@kraka/environment";
import {
  CommandIdSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  PairingCompletedSchema,
  PairingInviteIdSchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  type CommandReceipt,
  type SignedRequest,
  type PairingPending,
} from "@kraka/protocol";
import * as v from "valibot";
import { openAccessHost } from "../connection/access";
import { browserAssets, preflight } from "../connection/browser-listener";
import {
  discoverInterface,
  linkedConnectSources,
  type StaticInterface,
} from "../connection/static-interface";
import type { ExecutorInstances } from "../executor/executor-instances";
import { threadWork } from "../work/thread-work";
import { listenIdentity } from "../connection/identity";
import { identityRequests } from "../connection/identity-source";
import { advertisedMinor } from "../signed-requests/registry";
import {
  finishUpgradeBoot,
  fixtureDispatchGate,
  prepareUpgradeBoot,
  UpgradeRuntime,
} from "./upgrade";
import { requestStart } from "../service/host";
import { openWriterBase } from "./writer-base";
import { loginShellPath, settleHostPath } from "./host-path";
import { listenOwnerSocket, localOwnerRegistrar } from "./owner-socket";
import { commandRunner, locateTailscale, TailscaleReach } from "./tailscale-reach";
import { scheduledWork, watchIdle } from "./idle-exit";
import daemonManifest from "../../package.json";

declare const KRAKA_RELEASE_VERSION: string;
export type ForegroundMode = "print" | "open" | "service" | "desktop" | "background";

const emit = (record: unknown) => process.stdout.write(JSON.stringify(record) + "\n");
const commandId = () => v.parse(CommandIdSchema, crypto.randomUUID());
const unavailableUpgrade = (
  request: Extract<SignedRequest, { method: "environment.upgrade" }>,
): CommandReceipt => ({
  kind: "rejected",
  commandId: request.commandId,
  failure: { kind: "unsupported" },
});
async function openBrowser(url: string) {
  const custom = process.env.KRAKA_URL_OPENER;
  const argv = custom
    ? [custom, url]
    : process.platform === "win32"
      ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
      : [process.platform === "darwin" ? "open" : "xdg-open", url];
  const child = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  if ((await child.exited) !== 0) throw Error("Browser opener failed");
}

export async function startForeground(
  stateDir: string,
  mode: ForegroundMode,
  installRoot?: string,
  site?: StaticInterface,
  families?: readonly ExecutorFamily[],
  linkedOrigins: readonly string[] = [],
) {
  linkedConnectSources(null, linkedOrigins);
  return measureWriterStartup((mark) =>
    openForeground(stateDir, mode, installRoot, mark, site, families, linkedOrigins),
  );
}
async function openForeground(
  stateDir: string,
  mode: ForegroundMode,
  installRoot: string | undefined,
  mark: WriterStartupMark,
  site: StaticInterface | undefined,
  families: readonly ExecutorFamily[] | undefined,
  linkedOrigins: readonly string[],
) {
  const cleanup: (() => void | Promise<void>)[] = [];
  let closing: Promise<void> | undefined;
  function close() {
    closing ??= (async () => {
      process.off("SIGINT", close);
      process.off("SIGTERM", close);
      process.off("disconnect", close);
      const errors: unknown[] = [];
      for (const stop of cleanup.reverse()) {
        try {
          await stop();
        } catch (error) {
          errors.push(error);
        }
      }
      if (process.connected) process.disconnect?.();
      if (errors.length) throw new AggregateError(errors, "Foreground shutdown failed");
    })();
    return closing;
  }
  let boot = null as Awaited<ReturnType<typeof prepareUpgradeBoot>> | null;
  let upgradeRuntime: UpgradeRuntime | null = null;
  let executorsClosing: Promise<void> | null = null;
  const closeExecutors = (executors: ExecutorInstances) => (executorsClosing ??= executors.close());
  async function checkUpgrade(lease: DirectoryWriter, dir: string) {
    if (!installRoot) throw Error("Installed service is missing its installation root");
    const binaryVersion =
      typeof KRAKA_RELEASE_VERSION === "undefined" ? daemonManifest.version : KRAKA_RELEASE_VERSION;
    boot = await prepareUpgradeBoot({
      stateDirectory: dir,
      installRoot,
      writer: lease,
      binaryVersion,
      requestStart: ({ expectedVersion, restart }) =>
        requestStart({
          stateDirectory: dir,
          expectedVersion,
          ...(restart === undefined ? {} : { restart }),
        }),
    });
    mark("upgradePreflight");
  }
  let held = false;
  const base = await openWriterBase(stateDir, {
    mark,
    setup: (dir) =>
      mode === "service"
        ? {
            options: {
              accepting: () => !upgradeRuntime?.isFrozen(),
              upgradeEnvironment: (
                actor: Parameters<UpgradeRuntime["accept"]>[0],
                request: Parameters<UpgradeRuntime["accept"]>[1],
              ) =>
                upgradeRuntime?.accept(actor, request) ??
                Promise.resolve(unavailableUpgrade(request)),
            },
            probe: fixtureDispatchGate(dir),
          }
        : families
          ? { options: { families } }
          : undefined,
    locked(lease, dir) {
      held = true;
      if (mode === "service") return checkUpgrade(lease, dir);
    },
    ...(mode === "service"
      ? {
          stored: (store: EnvironmentStore) =>
            store.services.upgradeCoordinator.repairAcceptedReceipt(store.db),
        }
      : {}),
  }).catch(async (error) => {
    if (held) await close();
    throw error;
  });
  if (base.kind === "unconfirmed") throw Error(base.reason);
  if (base.kind === "existingInstance") {
    emit({ kind: base.kind, publication: base.instance });
    return;
  }
  const { lock, directory: dir, store } = base;
  const { executors, stops, portDiscovery } = base.services;
  cleanup.push(base.releaseLock, base.closeStore, base.closeFeatures, () =>
    closeExecutors(executors),
  );
  try {
    process.env.PATH = await settleHostPath(dir, process.env.PATH);
    const local =
      mode === "service" || mode === "desktop" || mode === "background"
        ? null
        : await openDeviceCredentials(clientDeviceFile());
    mark("owner");
    if (local) cleanup.push(local.close);
    let confirmed = false;
    const host = await openAccessHost(dir, {
      present: async () => confirmed && process.stdin.isTTY === true,
      approve: async (d) =>
        confirmed &&
        d.operation === "bootstrap" &&
        d.deviceId === local?.deviceId &&
        d.keyId === local?.keyId &&
        d.publicKey === local?.publicKey,
    });
    mark("access");
    cleanup.push(host.close);
    const environmentId = host.identity.id;
    const pairing =
      mode === "service" || mode === "desktop" || mode === "background"
        ? null
        : await (async () => {
            const localProject = registerProject({
              environmentId,
              transaction: store,
              realPath: process.cwd(),
              commandId: commandId(),
              actor: {
                id: v.parse(PrincipalIdSchema, "foreground-host"),
                environmentId,
                allows: (right) => right === "workspace.change",
              },
            });
            if (
              localProject.kind !== "accepted" ||
              localProject.result.kind !== "projectRegistered"
            )
              throw Error("Cannot register foreground working directory");
            const projectId = localProject.result.project.id;
            host.store.provisionProject(projectId);
            const target = { kind: "project", projectId } as const;
            const invite = createPairingInvite(
              environmentId,
              v.parse(PairingInviteIdSchema, crypto.randomUUID()),
              target,
              Date.now(),
            );
            if ((await host.store.create(invite)) !== "created")
              throw Error("Cannot create pairing invitation");
            return { projectId, target, invite };
          })();
    const work = threadWork(
      store,
      host,
      {
        get id() {
          if (!local) return host.store.environmentOwner();
          const owner = host.store.registeredOwner(local.deviceId, local.keyId, local.publicKey);
          if (!owner) throw Error("Foreground owner unavailable");
          return owner.principal.id;
        },
      },
      { executors, stops, portDiscovery },
      null,
      base.setup,
    );
    let workClosing: Promise<void> | null = null;
    const closeWork = () => (workClosing ??= work.close());
    cleanup.push(closeWork);
    if (mode === "service" && boot && installRoot) {
      upgradeRuntime = new UpgradeRuntime({
        store,
        writer: lock.lease,
        installRoot,
        release: boot.release,
        requestStart: ({ expectedVersion, restart }) =>
          requestStart({
            stateDirectory: dir,
            expectedVersion,
            ...(restart === undefined ? {} : { restart }),
          }),
        drain: async () => {
          await closeWork();
          await closeExecutors(executors);
        },
      });
    }
    host.port.openThread = (nonce, linkedOrigin) => work.openThread(nonce, true, linkedOrigin);
    host.port.protocolMinor = advertisedMinor;
    host.port.login = (device, req, session) =>
      executors.track(
        executors.login.command(
          {
            actor: {
              id: device.principal.id,
              environmentId,
              allows: (right, target) => !!host.store.ceiling(device.principal.id, target, right),
            },
            transaction: store,
            commandId: req.commandId,
          },
          session,
          req,
        ),
      );
    host.port.request = identityRequests({ services: work.services, access: host.port.request });
    const applications = new Map<string, PairingPending>();
    host.port.pairingPending = (p) => {
      if (p.inviteId === pairing?.invite.inviteId) {
        applications.set(p.requestId, p);
        emit(p);
      }
    };
    host.port.beforePairingReply = async (result) => {
      if (
        mode === "print" &&
        result.kind === "pairing.completed" &&
        applications.has(result.requestId)
      )
        emit(v.parse(PairingCompletedSchema, result));
    };
    host.port.confirmInstance = (nonce) =>
      nonce.endsWith("?idle") && (executors.active.size || work.busy) ? null : lock.confirm(nonce);
    const platform =
      process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
    host.port.configuration.description =
      mode === "desktop"
        ? platform === "macos"
          ? { owner: "desktop", platform, onLastWindow: "keepRunning", onDesktopQuit: "stop" }
          : { owner: "desktop", platform, onLastWindow: "stop", onDesktopQuit: "stop" }
        : {
            owner: mode === "service" ? "service" : "foreground",
            platform,
            onLastWindow: "keepRunning",
            onDesktopQuit: "keepRunning",
          };
    if (mode === "service" && boot) {
      const journal = await store.services.upgradeCoordinator.read();
      const header = readDatabaseHeader(store.db);
      if (!journal || !header) throw Error("Service boot state is incomplete");
      host.port.configuration.upgrade = upgradeView(journal.state, boot.release.version);
      await persistBootReport(dir, {
        instanceId: lock.lease.instanceId,
        activeReleaseVersion: boot.release.version,
        databaseFormat: header.format,
        serviceOwner: "service",
        writerStatus: "ready",
        recoveryOutcome: boot.recoveryOutcome,
      });
    }
    const browserOrigin = process.env.KRAKA_BROWSER_ORIGIN;
    if (browserOrigin && !browserOrigin.startsWith("https://"))
      throw Error("Private browser route requires HTTPS");
    let tailscale: () => { phase: string; dnsName: string | null } | null = () => null;
    const listener = listenIdentity(host.port, 0, browserOrigin ? [browserOrigin] : [], undefined, {
      binding: await preflight({ host: "127.0.0.1", port: 0 }),
      asset: await browserAssets(),
      interface: site ?? (await discoverInterface()),
      linkedSources: () => linkedConnectSources(tailscale(), linkedOrigins),
    });
    cleanup.push(listener.close);
    mark("listener");
    const reach = new TailscaleReach({
      store: host.store,
      locate: () => locateTailscale(),
      runner: (binary) => commandRunner(binary),
      openDoor: (origin) => listener.openReach(origin),
    });
    host.store.origins = () => {
      const published = reach.origin();
      return [
        ...(published ? [{ origin: published, via: "tailscale" as const }] : []),
        { origin: listener.origin, via: "loopback" as const },
        ...(browserOrigin ? [{ origin: browserOrigin, via: "configured" as const }] : []),
      ];
    };
    host.controls = {
      runsAs:
        mode === "service" || mode === "desktop" || mode === "background" ? mode : "foreground",
      reach: () => ({ origins: [...host.store.origins()], tailscale: reach.current() }),
      setTailscale: (enabled) =>
        reach
          .setEnabled(enabled)
          .then((tailscale) => ({ origins: [...host.store.origins()], tailscale })),
      revision: () => reach.revision(),
    };
    tailscale = () => reach.current();
    reach.start();
    cleanup.push(() => reach.close());
    const ownerTarget = () => {
      if (pairing) return pairing.target;
      const first = store.db
        .query<{ id: string }, [string]>(
          "SELECT id FROM projects WHERE environment=? ORDER BY rowid LIMIT 1",
        )
        .get(environmentId);
      if (first) return { kind: "project", projectId: v.parse(ProjectIdSchema, first.id) } as const;
      const registered = registerProject({
        environmentId,
        transaction: store,
        realPath: process.cwd(),
        commandId: commandId(),
        actor: {
          id: v.parse(PrincipalIdSchema, "foreground-host"),
          environmentId,
          allows: (right) => right === "workspace.change",
        },
      });
      if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
        throw Error("Cannot register a project for the owner device");
      host.store.provisionProject(registered.result.project.id);
      return { kind: "project", projectId: registered.result.project.id } as const;
    };
    const ownerSocket = await listenOwnerSocket({
      directory: dir,
      identity: host.identity,
      register: localOwnerRegistrar(host, ownerTarget),
    });
    if ("refused" in ownerSocket)
      process.stderr.write(
        `Same-user owner registration is off (${ownerSocket.refused}); the state directory and its owner.sock must be private to this user.\n`,
      );
    else cleanup.push(ownerSocket.close);
    const endpoint = new URL("/ws", listener.origin);
    endpoint.protocol = "ws:";
    if (mode === "service" && boot) {
      await finishUpgradeBoot({ store, writer: lock.lease, activeVersion: boot.release.version });
      const journal = await store.services.upgradeCoordinator.read();
      if (journal)
        host.port.configuration.upgrade = upgradeView(journal.state, boot.release.version);
    }
    work.recover(() => {
      mark("registerRecovery");
      const publication = lock.publish(endpoint.href);
      mark("publish");
      emit({ kind: "ready", publication });
    });
    if (mode === "background") {
      const idle = watchIdle({
        facts: () => ({
          minutes: host.store.hostSettings().idleExitMinutes,
          rounds: executors.active.size,
          busy: work.busy,
          connections: listener.connections(),
          tailscaleReach: host.store.hostSettings().tailscaleReach,
          scheduled: scheduledWork(store),
        }),
        exit: () => {
          void close().then(
            () => process.exit(0),
            () => process.exit(1),
          );
        },
      });
      cleanup.push(() => idle.stop());
    }
    if (mode === "service" || mode === "desktop" || mode === "background") {
      const shell = new AbortController();
      const settling = settleHostPath(dir, process.env.PATH, () => loginShellPath(shell.signal))
        .then((path) => {
          process.env.PATH = path;
        })
        .catch(() => undefined);
      cleanup.push(() => {
        shell.abort();
        return settling;
      });
    }
    if (process.connected) process.once("disconnect", close);
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
    if (!pairing || !local) {
      if (mode === "desktop") {
        const parent = createInterface({ input: process.stdin });
        parent.on("line", (line) => {
          if (line === "stop-owned") parent.close();
        });
        parent.once("close", () => void close());
        cleanup.push(() => parent.close());
      }
      return close;
    }
    const { projectId, invite, target } = pairing;
    const url = new URL("/", listener.origin);
    url.hash = new URLSearchParams({
      environmentId,
      publicKey: host.identity.publicKey,
      keyVersion: String(host.identity.keyVersion),
      projectId,
      inviteId: invite.inviteId,
    }).toString();
    if (mode === "print")
      emit({
        kind: "pairing",
        environmentId,
        inviteId: invite.inviteId,
        url: url.href,
        expiresAt: invite.expiresAt,
      });
    if (!local) return;
    const ownerCode = randomInt(1_000_000).toString().padStart(6, "0");
    let existing = local.load(environmentId);
    if (existing?.kind !== "registered" && !("refused" in ownerSocket)) {
      const bootstrapped = await bootstrapLocalOwner({
        stateDirectory: dir,
        expected: host.identity,
        device: local,
      });
      if (bootstrapped.kind === "registered") {
        local.saveHostRegistration(bootstrapped.registration);
        existing = local.load(environmentId);
        emit({
          kind: "owner.registered",
          environmentId,
          principal: bootstrapped.registration.principal,
        });
      }
    }
    if (existing?.kind !== "registered")
      emit({
        kind: "owner.confirm",
        identity: host.identity,
        deviceId: local.deviceId,
        keyId: local.keyId,
        publicKey: local.publicKey,
        confirmationCode: ownerCode,
        command: "register " + ownerCode,
      });
    const input = createInterface({ input: process.stdin, terminal: false });
    let handling = Promise.resolve();
    cleanup.push(
      () => handling,
      () => input.close(),
    );
    async function handle(line: string) {
      if (line === "register " + ownerCode && !confirmed) {
        confirmed = true;
        try {
          if (!local) throw Error("Owner unavailable");
          if (!host.store.registeredOwner(local.deviceId, local.keyId, local.publicKey))
            await host.trusted.confirm({
              kind: "bootstrap",
              environment: host.identity,
              deviceId: local.deviceId,
              keyId: local.keyId,
              publicKey: local.publicKey,
            });
          const device = host.store.registeredOwner(local.deviceId, local.keyId, local.publicKey);
          if (!device) throw Error("Owner confirmation denied");
          local.saveHostRegistration({
            kind: "registered",
            identity: host.identity,
            deviceId: local.deviceId,
            keyId: local.keyId,
            publicKey: local.publicKey,
            target,
            ...device,
            permissions: [...DEFAULT_DEVICE_PERMISSIONS],
          });
          emit({ kind: "owner.registered", environmentId, principal: device.principal });
        } finally {
          confirmed = false;
        }
        return;
      }
      if (!local) throw Error("Owner unavailable");
      const [action, id, code, ...rest] = line.trim().split(/\s+/);
      const pending = id ? applications.get(id) : undefined;
      const owner = host.store.registeredOwner(local.deviceId, local.keyId, local.publicKey);
      if (
        action !== "approve" ||
        rest.length ||
        !pending ||
        pending.confirmationCode !== code ||
        !owner
      )
        throw Error("Expected approve REQUEST_ID CONFIRMATION_CODE from the registered owner");
      const receipt = host.store.command(owner, {
        method: "device.pairing.approve",
        commandId: commandId(),
        payload: {
          requestId: pending.requestId,
          confirmationCode: code,
          permissions: pending.permissions,
        },
      });
      if (receipt.kind !== "accepted") throw Error("Pairing approval denied");
    }
    input.on("line", (line) => {
      handling = handling
        .then(() => handle(line))
        .catch(() => {
          process.stderr.write("Host confirmation denied. Check the device, request and code.\n");
        });
    });
    if (mode === "open") {
      try {
        await openBrowser(url.href);
        emit({ kind: "browser.opened" });
      } catch {
        process.exitCode = 1;
        process.stderr.write(
          "Browser could not open. The foreground daemon is running at " + listener.origin + "\n",
        );
      }
    }
  } catch (e) {
    await close();
    throw e;
  }
}
