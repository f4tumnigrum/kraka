import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import * as v from "valibot";
import { deviceCommand } from "@kraka/cli-client";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceIdSchema,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
} from "@kraka/protocol";
import { localOwnerState, ownerAccess } from "../../testing/local-writer";
import { startWriter } from "../host/writer-host";
import { listenOwnerSocket, localOwnerRegistrar } from "../host/owner-socket";

const linuxFirefox = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

function publicPoint() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y } = createPublicKey(privateKey).export({ format: "jwk" });
  return v.parse(
    P256PublicKeySchema,
    Buffer.concat([
      Buffer.from([4]),
      Buffer.from(x ?? "", "base64url"),
      Buffer.from(y ?? "", "base64url"),
    ]).toString("base64url"),
  );
}

async function until(check: () => boolean, what: string) {
  const deadline = Date.now() + 8_000;
  while (!check()) {
    if (Date.now() > deadline) throw Error(`Timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
}

test("kraka device invite reads approve and reject lines from its input, refuses a wrong line and ends when the invite is withdrawn", async () => {
  const state = localOwnerState();
  chmodSync(state.directory, 0o700);
  const clientDirectory = mkdtempSync(join(tmpdir(), "kraka-cli-device-"));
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
  const input = new PassThrough();
  const printed: string[] = [];
  try {
    const running = deviceCommand(
      "invite",
      host.identity.id,
      writer.instance.endpoint,
      state.directory,
      {},
      (line) => printed.push(line),
      input,
    );
    let failed: unknown = null;
    running.catch((error: unknown) => {
      failed = error;
    });
    await until(
      () => failed !== null || printed.some((line) => line.startsWith("compare the code")),
      "the invite prompt",
    );
    if (failed) throw failed;
    const invite = host.store.db.query<{ id: string }, []>("SELECT id FROM invites").get();
    if (!invite) throw Error("Expected an open invite");
    const apply = (label: string) => {
      const requestId = v.parse(PairingRequestIdSchema, crypto.randomUUID());
      const applied = host.store.application(
        {
          kind: "pairing.request",
          environmentId: host.identity.id,
          inviteId: v.parse(PairingInviteIdSchema, invite.id),
          requestId,
          deviceId: v.parse(DeviceIdSchema, crypto.randomUUID()),
          publicKey: publicPoint(),
          target: { kind: "environment", environmentId: host.identity.id },
          requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
          label,
        },
        { userAgent: linuxFirefox, origin: "https://studio.example-tailnet.ts.net" },
      );
      expect(applied).toMatchObject({ kind: "pairing.pending" });
      return requestId;
    };
    const first = apply("First laptop");
    await until(
      () => printed.some((line) => line.startsWith(`applicant ${first}`)),
      "the first applicant",
    );
    input.write("approve someone-else 123456\n");
    await until(
      () => printed.some((line) => line.startsWith("expected approve REQUEST_ID CODE")),
      "the refusal of an unknown applicant",
    );
    input.write(`reject ${first}\n`);
    await until(() => printed.includes(`rejected ${first}`), "the rejection");
    const second = apply("Second laptop");
    await until(
      () => printed.some((line) => line.startsWith(`applicant ${second}`)),
      "the second applicant",
    );
    const shown = printed.find((line) => line.startsWith(`applicant ${second}`)) ?? "";
    const code = /code (\S+)/.exec(shown)?.[1];
    if (!code) throw Error(`No confirmation code in ${shown}`);
    input.write(`approve ${second} 000000\n`);
    await until(
      () => printed.some((line) => line.startsWith("device.pairing.approve refused")),
      "the refusal of a wrong code",
    );
    input.write(`approve ${second} ${code}\n`);
    await until(() => printed.includes(`approved ${second}`), "the approval");
    await host.store.apply(
      v.parse(PairingInviteIdSchema, invite.id),
      { kind: "cancel" },
      Date.now(),
    );
    await running;
    expect(printed.at(-1)).toBe("the invite is used, cancelled or expired");
  } finally {
    input.destroy();
    await socket.close();
    await writer.close();
    host.close();
    if (previous === undefined) delete process.env.KRAKA_CLIENT_DIR;
    else process.env.KRAKA_CLIENT_DIR = previous;
    rmSync(state.directory, { recursive: true, force: true });
    rmSync(clientDirectory, { recursive: true, force: true });
  }
}, 30_000);
