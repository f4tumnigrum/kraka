import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { deviceCommand } from "@kraka/cli-client";
import {
  CommandIdSchema,
  DeviceIdSchema,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  type PairingRequestId,
} from "@kraka/protocol";
import { pageDevice } from "../../testing/linked-page";
import { localOwnerState, ownerAccess } from "../../testing/local-writer";
import { startWriter } from "../host/writer-host";
import { listenOwnerSocket, localOwnerRegistrar } from "../host/owner-socket";

const linuxFirefox = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

test("kraka device pending lists the waiting codes and kraka device approve takes exactly one of them", async () => {
  const state = localOwnerState();
  chmodSync(state.directory, 0o700);
  const clientDirectory = mkdtempSync(join(tmpdir(), "kraka-cli-approve-"));
  const previous = process.env.KRAKA_CLIENT_DIR;
  process.env.KRAKA_CLIENT_DIR = clientDirectory;
  const { host, owner } = await ownerAccess(state.directory, state.privateKey);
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
  const actor = host.store.device(owner.deviceId);
  if (!actor) throw Error("Expected the owner device");
  const run = async (action: "pending" | "approve", options: { json?: boolean; code?: string }) => {
    const printed: string[] = [];
    const failure = await deviceCommand(
      action,
      host.identity.id,
      writer.instance.endpoint,
      state.directory,
      options,
      (line) => printed.push(line),
    ).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    return { printed, failure };
  };
  const invite = () => {
    const receipt = host.store.command(actor, {
      method: "device.invite",
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
      payload: {},
    });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "deviceInvited")
      throw Error("Expected an invite");
    return receipt.result.invitation.inviteId;
  };
  const apply = (inviteId: string, label: string, pageOrigin: string | null = null) => {
    const device = pageDevice();
    const requestId: PairingRequestId = v.parse(PairingRequestIdSchema, crypto.randomUUID());
    const applied = host.store.application(
      {
        kind: "pairing.request",
        environmentId: host.identity.id,
        inviteId: v.parse(PairingInviteIdSchema, inviteId),
        requestId,
        deviceId: v.parse(DeviceIdSchema, device.deviceId),
        publicKey: v.parse(P256PublicKeySchema, device.publicKey),
        target: { kind: "environment", environmentId: host.identity.id },
        requestedPermissions: ["thread.view", "thread.send"],
        label,
      },
      { userAgent: linuxFirefox, origin: null, pageOrigin },
    );
    if (typeof applied === "string") throw Error(applied);
    return applied;
  };
  try {
    expect(await run("pending", {})).toEqual({
      printed: ["no application is waiting"],
      failure: null,
    });
    expect((await run("approve", { code: "123456" })).failure).toBe(
      "No application is waiting; open the pairing link on the new device first",
    );
    const first = invite();
    const laptop = apply(first, "Laptop", "https://studio.tail1234.ts.net");
    const listed = await run("pending", { json: true });
    expect(JSON.parse(listed.printed[0] ?? "[]")).toEqual([
      expect.objectContaining({
        requestId: laptop.requestId,
        confirmationCode: laptop.confirmationCode,
        label: "Laptop",
        state: "waiting",
        pageOrigin: "https://studio.tail1234.ts.net",
      }),
    ]);
    const text = await run("pending", {});
    expect(text.printed).toEqual([
      `applicant ${laptop.requestId}  "Laptop"  linux/firefox  code ${laptop.confirmationCode}  rights thread.view,thread.send  from the page at https://studio.tail1234.ts.net  waiting`,
    ]);
    for (const code of ["12345", "1234567", "abcdef", ""])
      expect((await run("approve", { code })).failure).toBe(
        "Expected device approve CODE with the six digits the applicant's screen shows",
      );
    const wrong = laptop.confirmationCode === "000000" ? "000001" : "000000";
    expect((await run("approve", { code: wrong })).failure).toBe(
      `No waiting application shows code ${wrong}; compare the code on the applicant's screen with kraka device pending`,
    );
    const twin = apply(invite(), "Phone");
    const stored = host.store.invitation(twin.inviteId);
    if (!stored) throw Error("Expected the second invite");
    host.store.db.run("UPDATE invites SET body=? WHERE id=?", [
      JSON.stringify({
        ...stored,
        applications: stored.applications.map((a) => ({
          ...a,
          confirmationCode: laptop.confirmationCode,
        })),
      }),
      twin.inviteId,
    ]);
    expect((await run("approve", { code: laptop.confirmationCode })).failure).toBe(
      `2 waiting applications show code ${laptop.confirmationCode}; reject the ones you do not know in the interface or cancel their invites, then approve again`,
    );
    host.store.command(actor, {
      method: "device.pairing.cancel",
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
      payload: { inviteId: twin.inviteId },
    });
    expect(await run("approve", { code: laptop.confirmationCode })).toEqual({
      printed: [
        `approved "Laptop" from the page at https://studio.tail1234.ts.net; the device finishes pairing on its own`,
      ],
      failure: null,
    });
    expect(host.store.invitation(v.parse(PairingInviteIdSchema, first))?.kind).toBe("selected");
    const after = await run("pending", { json: true });
    expect(JSON.parse(after.printed[0] ?? "[]")).toEqual([
      expect.objectContaining({ requestId: laptop.requestId, state: "approved" }),
    ]);
    expect((await run("approve", { code: laptop.confirmationCode })).failure).toBe(
      "No application is waiting; open the pairing link on the new device first",
    );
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
