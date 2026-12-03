import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { deviceCommand, openDeviceCredentials } from "@kraka/cli-client";
import { CommandIdSchema } from "@kraka/protocol";
import { deviceSigner, localOwnerState, ownerAccess } from "../../testing/local-writer";
import { startWriter } from "../host/writer-host";
import { listenOwnerSocket, localOwnerRegistrar } from "../host/owner-socket";

test("a command line whose device was revoked registers a new device over the owner socket and goes on", async () => {
  const state = localOwnerState();
  chmodSync(state.directory, 0o700);
  const clientDirectory = mkdtempSync(join(tmpdir(), "kraka-cli-reregister-"));
  const previous = process.env.KRAKA_CLIENT_DIR;
  process.env.KRAKA_CLIENT_DIR = clientDirectory;
  const { host } = await ownerAccess(state.directory, state.privateKey);
  const writer = await startWriter(state.directory, null, { options: { accessHost: host } });
  if (writer.kind !== "ready") throw Error("Expected an owned writer");
  const socket = await listenOwnerSocket({
    directory: state.directory,
    identity: host.identity,
    register: localOwnerRegistrar(host, () => ({
      kind: "environment",
      environmentId: host.identity.id,
    })),
  });
  if ("refused" in socket) throw Error(socket.refused);
  const list = async () => {
    const printed: string[] = [];
    await deviceCommand(
      "list",
      host.identity.id,
      writer.instance.endpoint,
      state.directory,
      { json: true },
      (line) => printed.push(line),
    );
    return printed.join("\n");
  };
  const cliDevice = async () => {
    const device = await openDeviceCredentials(join(clientDirectory, "device.sqlite"));
    try {
      return { deviceId: device.deviceId, keyId: device.keyId };
    } finally {
      device.close();
    }
  };
  try {
    await list();
    const first = await cliDevice();
    const owner = host.store.device(deviceSigner.deviceId);
    if (!owner) throw Error("Missing owner");
    expect(
      host.store.revokeDevice({
        actor: owner,
        deviceId: first.deviceId,
        deviceKeyId: first.keyId,
        commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
      }).kind,
    ).toBe("accepted");
    const listed = await list();
    const second = await cliDevice();
    expect(second.deviceId).not.toBe(first.deviceId);
    expect(listed).toContain(second.deviceId);
    expect(listed).not.toContain(first.deviceId);
  } finally {
    await socket.close();
    await writer.close();
    host.close();
    if (previous === undefined) delete process.env.KRAKA_CLIENT_DIR;
    else process.env.KRAKA_CLIENT_DIR = previous;
    rmSync(state.directory, { recursive: true, force: true });
    rmSync(clientDirectory, { recursive: true, force: true });
  }
}, 30_000);
