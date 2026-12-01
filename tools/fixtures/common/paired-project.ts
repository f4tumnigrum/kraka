// One of three ways a test gets a running environment. This one starts pairing-daemon.ts, which
// serves the environment's identity and no writer, and pairs devices with it: use it when a case
// needs devices that connect through a route with their own credentials. A case that then needs
// work done starts a writer (writer-fixture.ts) or the installed daemon (installed.ts) in the
// same state directory's host/.
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import * as v from "valibot";
import {
  DevicePrincipalSchema,
  DeviceKeySchema,
  EnvironmentIdentitySchema,
  ProjectIdSchema,
  ThreadIdSchema,
  canonicalJson,
  type EnvironmentIdentity,
  type PermissionItem,
  type ProjectId,
  type PairingInviteId,
  type DevicePairingResult,
  type PairingPending,
} from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  selectRoute,
  type RouteCommand,
  type RouteDial,
  type RouteEvent,
  type SocketEvent,
} from "@kraka/client-runtime";
import {
  dialRoute,
  routeClock,
  openDeviceCredentials,
  pairingDisplay,
  pairingConnection,
  type LocalDevice,
} from "@kraka/cli-client";
import { route } from "../route/route-network";
import { Journal } from "../shared/journal";
import { executorProbeMs } from "./refresh-executor";
import { removeFixtureState, terminate, within } from "../shared/replay-process";
import { commandId } from "../shared/command-id";

export const principalKey = v.object({
  principal: DevicePrincipalSchema,
  deviceKey: DeviceKeySchema,
});
export async function connectDevice(
  origin: string,
  identity: EnvironmentIdentity,
  device: LocalDevice,
  principal: v.InferOutput<typeof DevicePrincipalSchema>,
  dial: RouteDial = dialRoute,
  stage?: (label: string) => void,
) {
  const events = new Journal<RouteEvent>(),
    traffic = new Journal<SocketEvent>();
  const selector = selectRoute({
    expectedIdentity: identity,
    orderedRoutes: [route(identity, "local", origin)],
    activeEpoch: 1,
    clock: routeClock,
    random: { bytes: (n) => crypto.getRandomValues(new Uint8Array(n)) },
    verify: verifyP256,
    dial: (url, receive) =>
      dial(url, (e) => {
        traffic.push(e);
        receive(e);
      }),
    credentials: {
      identity,
      principal,
      signer: { kind: "device", deviceId: device.deviceId, keyId: device.keyId },
      sign: device.sign,
    },
    observe: (e) => events.push(e),
  });
  try {
    stage?.("authorize device and receive session configuration");
    const ready = await events.until(
      (e) => e.kind === "sender" || e.kind === "diagnostic",
      0,
      undefined,
      "device authorization on " + origin,
    );
    if (ready.kind !== "sender")
      throw Error(`Device authorization failed: ${JSON.stringify(ready)}`);
    return {
      device,
      principal,
      events,
      traffic,
      configuration: ready.configuration,
      close: selector.close,
      // The budget is how long the receipt may take. A command that starts processes on the
      // environment host needs more than the ordinary observation margin.
      async request(input: RouteCommand, budgetMs?: number) {
        stage?.("signed receipt for " + input.method);
        const cmd = device.freeze(input),
          start = events.items.length;
        if (!(await selector.send(cmd))) throw Error("Device cannot send");
        const event = await events.until(
          (e) => e.kind === "receipt" && e.receipt.commandId === cmd.commandId,
          start,
          budgetMs ?? (input.method === "executor.refresh" ? executorProbeMs : undefined),
          "the receipt for " + input.method,
        );
        if (event.kind !== "receipt") throw Error("Missing command receipt");
        return event.receipt;
      },
    };
  } catch (e) {
    selector.close();
    throw e;
  }
}
export type Client = Awaited<ReturnType<typeof connectDevice>>;
export interface BrowserPeerOptions {
  outbox?: "send" | "reject" | "approval";
  host: string;
  port: number;
  publicOrigin?: string;
  certificate?: string;
  privateKey?: string;
}
export async function startTestHost(
  dir: string,
  signal?: AbortSignal,
  browser?: BrowserPeerOptions,
  stage?: (label: string) => void,
) {
  const publication = Promise.withResolvers<unknown>();
  const events = new Journal<Record<string, unknown>>();
  const p = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "pairing-daemon.ts"),
      dir,
      ...(browser ? [JSON.stringify(browser)] : []),
    ],
    {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      ...(signal && { signal }),
      ipc(message: unknown) {
        if (!message || typeof message !== "object") return;
        events.push(message as Record<string, unknown>);
        if ("event" in message && message.event === "ready") publication.resolve(message);
      },
    },
  );
  const stderr = new Response(p.stderr).text();
  const ended = p.exited.then(async (code) => ({ event: "exit", code, error: await stderr }));
  void ended.then((e) => {
    events.push(e);
    publication.reject(Error(`Fixture exited (${e.code}): ${e.error}`));
  });
  async function event(kind: string, budgetMs?: number) {
    stage?.("host event " + kind);
    const e = await events.until((m) => m.event === kind || m.event === "exit", 0, budgetMs);
    if (e.event === "exit") throw Error(`Fixture exited: ${e.error}`);
    return e;
  }
  async function control(op: string, payload: object = {}) {
    stage?.("host acknowledgment for " + op);
    const id = crypto.randomUUID();
    p.send({ id, op, ...payload });
    const e = await events.until((e) => e.response === id || e.event === "exit");
    if (e.error || e.event === "exit") throw Error(String(e.error));
    return e.value;
  }
  try {
    stage?.("pairing host ready over IPC");
    const { identity, origin } = v.parse(
      v.object({ identity: EnvironmentIdentitySchema, origin: v.string() }),
      await publication.promise,
    );
    return {
      identity,
      origin,
      events,
      event,
      control,
      async stop() {
        try {
          if (p.exitCode === null && p.signalCode === null) {
            await control("stop");
            await within(ended, 15000, "Fixture shutdown");
          }
        } finally {
          await terminate(p);
        }
      },
    };
  } catch (e) {
    await terminate(p);
    throw e;
  }
}
export async function invite(owner: Client, projectId: ProjectId) {
  const receipt = await owner.request({
    method: "device.pairing.invite",
    commandId: commandId(),
    payload: { projectId },
  });
  if (receipt.kind !== "accepted" || receipt.result.kind !== "pairingInvited")
    throw Error("Invitation denied");
  return receipt.result.inviteId;
}
export async function pendingFor(owner: Client, projectId: ProjectId, inviteId: PairingInviteId) {
  let after: string | null = null;
  const rows: PairingPending[] = [];
  do {
    const r = await owner.request({
      method: "device.pairing.listApplications",
      commandId: commandId(),
      payload: { target: { kind: "project", projectId }, inviteId, after },
    });
    if (r.kind !== "accepted" || r.result.kind !== "applicationsListed")
      throw Error("Applications unavailable");
    rows.push(...r.result.applications);
    after = r.result.next;
  } while (after);
  return rows;
}
export async function approve(owner: Client, pending: PairingPending) {
  if (pending.target.kind !== "project") throw Error("Expected project invitation");
  const manager = (await pendingFor(owner, pending.target.projectId, pending.inviteId)).find(
    (row) => row.requestId === pending.requestId,
  );
  if (!manager || canonicalJson(pairingDisplay(manager)) !== canonicalJson(pairingDisplay(pending)))
    throw Error("Owner and applicant displays differ");
  const result = await owner.request({
    method: "device.pairing.approve",
    commandId: commandId(),
    payload: {
      requestId: manager.requestId,
      confirmationCode: manager.confirmationCode,
      permissions: manager.permissions,
    },
  });
  if (result.kind !== "accepted") throw Error(`Approval denied: ${JSON.stringify(result)}`);
}
export async function beginApplication(
  device: LocalDevice,
  origin: string,
  identity: EnvironmentIdentity,
  projectId: ProjectId,
  inviteId: PairingInviteId,
  permissions: PermissionItem[],
) {
  const record = device.prepare(identity, projectId, inviteId, permissions);
  const socket = await pairingConnection(origin, identity);
  try {
    const pending = await socket.apply(record);
    return {
      socket,
      pending,
      record,
      async proof() {
        const c = await socket.challenge();
        return socket.proof(device, record, c);
      },
      finish(result: DevicePairingResult) {
        if (result.kind !== "pairing.completed") throw Error(result.reason);
        const claimed = device.load(identity.id);
        if (claimed?.kind !== "pendingExchange") throw Error("Missing selected claim");
        return device.complete(claimed, identity, result);
      },
    };
  } catch (e) {
    socket.close();
    throw e;
  }
}
export async function startPairedProject({
  stateDir: parent,
  projectId,
  requests,
  browser,
  devices,
  signal,
  stage,
}: {
  stateDir: string;
  projectId: string | ((stateDir: string) => Promise<string>);
  browser?: BrowserPeerOptions;
  requests: readonly (readonly PermissionItem[])[];
  devices?: { owner: LocalDevice; applicants: readonly LocalDevice[] };
  signal?: AbortSignal;
  stage?: (label: string) => void;
}) {
  const threadId = v.parse(ThreadIdSchema, crypto.randomUUID());
  const credentials: LocalDevice[] = [];
  const connections: Client[] = [];
  const clients: Client[] = [];
  const stateDir = await mkdtemp(join(parent, "paired-"));
  const project = v.parse(
    ProjectIdSchema,
    typeof projectId === "string" ? projectId : await projectId(stateDir),
  );
  let host = await startTestHost(stateDir, signal, browser, stage).catch(async (error) => {
    await removeFixtureState(stateDir);
    throw error;
  });
  const { identity } = host;
  async function local(name: string) {
    const dir = join(stateDir, name);

    stage?.("open device credentials for " + name);
    const d = await openDeviceCredentials(join(dir, "device.sqlite"));
    credentials.push(d);
    return d;
  }
  async function attach(d: LocalDevice, principal: v.InferOutput<typeof DevicePrincipalSchema>) {
    const c = await connectDevice(host.origin, identity, d, principal, dialRoute, stage);
    connections.push(c);
    return c;
  }
  async function close() {
    stage?.("close subscribed device sockets");
    for (const c of connections.splice(0)) c.close();
    try {
      stage?.("stop pairing daemon");
      await host.stop();
    } finally {
      stage?.("close credential stores and remove pairing state");
      for (const d of credentials.splice(0)) d.close();
      await removeFixtureState(stateDir);
    }
  }
  try {
    await host.control("project", { projectId: project, threadId });
    const device = devices?.owner ?? (await local("owner"));
    const ownerInput = {
      deviceId: device.deviceId,
      keyId: device.keyId,
      publicKey: device.publicKey,
    };
    await host.control("atHost", { allowed: false });
    if ((await host.control("owner", ownerInput)) !== null)
      throw Error("Registration without presence");
    await host.control("atHost", { allowed: true });
    const first = v.parse(principalKey, await host.control("owner", ownerInput));
    let owner = await attach(device, first.principal);
    for (const [index, permissions] of requests.entries()) {
      const d = devices?.applicants[index] ?? (await local(`device-${index}`));
      const id = await invite(owner, project);
      stage?.("applicant hello and pending application");
      const app = await beginApplication(d, host.origin, identity, project, id, [...permissions]);
      try {
        await approve(owner, app.pending);
        stage?.("selected applicant challenge and signature");
        app.socket.send(await app.proof());
        stage?.("applicant exchange receipt");
        const registration = app.finish(await app.socket.result());
        clients.push(await attach(d, registration.principal));
      } finally {
        app.socket.close();
      }
    }
    return {
      identity,
      stateDir,
      projectId: project,
      threadId,
      clients,
      get host() {
        return host;
      },
      get owner() {
        return owner;
      },
      local,
      attach,
      close,
      async restart() {
        owner.close();
        for (const c of clients) c.close();
        await host.stop();
        host = await startTestHost(stateDir, signal, browser, stage);
        if (canonicalJson(host.identity) !== canonicalJson(identity))
          throw Error("Environment identity changed");
        owner = await attach(device, first.principal);
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
