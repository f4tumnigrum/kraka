import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import * as v from "valibot";
import {
  CommandIdSchema,
  DeviceIdSchema,
  PROTOCOL_FEATURES,
  type CommandReceipt,
  type SignedRequest,
} from "@kraka/protocol";
import { openPageSocket, pageDevice, UpgradeRefused } from "../../testing/linked-page";
import { deviceSocket, localOwnerState, ownerAccess } from "../../testing/local-writer";
import { replayScriptExecutor } from "../../testing/replay-scripts";
import { advertisedMinor } from "../signed-requests/registry";
import { listenBrowserDaemon } from "./browser-daemon";

const pageA = "https://a.example-tailnet.ts.net";

test("the thread socket admits a foreign page only as a device bound to that page", async () => {
  const state = localOwnerState();
  const { host, owner } = await ownerAccess(state.directory, state.privateKey);
  const daemon = await listenBrowserDaemon(
    state.directory,
    { host: "127.0.0.1", port: 0 },
    { access: host, families: [replayScriptExecutor({ paceMs: 0 }).family] },
  );
  const actor = host.store.device(owner.deviceId);
  if (!actor) throw Error("Expected the owner device");
  const command = (request: Pick<SignedRequest, "method" | "payload">): CommandReceipt =>
    host.store.command(actor, {
      ...request,
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    } as Parameters<typeof host.store.command>[1]);
  const origin = daemon.ready.origin;
  const refused = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: unknown) => (error instanceof UpgradeRefused ? error.status : String(error)),
    );
  try {
    const invited = command({ method: "device.invite", payload: {} });
    if (invited.kind !== "accepted" || invited.result.kind !== "deviceInvited") throw Error();
    const inviteId = invited.result.invitation.inviteId;
    expect(
      await refused(
        openPageSocket(origin, { origin: pageA, invite: inviteId, protocol: "kraka.thread.v1" }),
      ),
    ).toBe(403);
    expect(
      await refused(openPageSocket(origin, { origin: pageA, protocol: "kraka.thread.v1" })),
    ).toBe(403);

    const device = pageDevice();
    const pairing = await openPageSocket(origin, { origin: pageA, invite: inviteId });
    const requestId = pairing.applyForPairing(device, inviteId);
    const pending = await pairing.next();
    command({
      method: "device.pairing.approve",
      payload: {
        requestId,
        confirmationCode: pending?.confirmationCode,
        permissions: pending?.permissions,
      },
    });
    const challenge = await pairing.next();
    if (challenge?.kind !== "pairing.challenge") throw Error("Expected a challenge");
    pairing.sendExchange(device, challenge, inviteId);
    expect(await pairing.next()).toMatchObject({ kind: "pairing.completed" });
    pairing.close();

    const signer = { kind: "device" as const, deviceId: device.deviceId, keyId: device.keyId };
    const thread = await deviceSocket(
      origin,
      device.privateKey,
      advertisedMinor,
      PROTOCOL_FEATURES,
      "kraka.thread.v1",
      { origin: pageA, signer },
    );
    expect(await thread.send("device.forget", { deviceId: "someone-else" })).toMatchObject({
      kind: "rejected",
    });
    const asOwner = await deviceSocket(
      origin,
      state.privateKey,
      advertisedMinor,
      PROTOCOL_FEATURES,
      "kraka.thread.v1",
      { origin: pageA, signer: { kind: "device", deviceId: owner.deviceId, keyId: "owner-key" } },
    ).then(
      () => "admitted",
      (error: unknown) => String(error),
    );
    expect(asOwner).toContain("Thread socket closed");

    expect(command({ method: "device.revoke", payload: { deviceId: device.deviceId } }).kind).toBe(
      "accepted",
    );
    expect(await thread.send("device.list", {})).toMatchObject({ kind: "closed" });
    expect(host.store.pageOrigin(v.parse(DeviceIdSchema, device.deviceId))).toBeNull();
    expect(
      await refused(openPageSocket(origin, { origin: pageA, protocol: "kraka.thread.v1" })),
    ).toBe(403);
  } finally {
    await daemon.shutdown();
    host.close();
    rmSync(state.directory, { recursive: true, force: true });
  }
}, 60_000);
