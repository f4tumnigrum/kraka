import type { EnvironmentId, TerminalSession, CommandReceipt } from "@kraka/protocol";
import type { TerminalUpdate } from "@kraka/client-runtime";
import { connectGitClient } from "./git-client";
import { clientDeviceFile } from "./identity";
import { openDeviceCredentials } from "./pairing";
import { ownDetach } from "./terminal-detach";
import * as v from "valibot";
import { TerminalAttachSchema, TerminalOpenSchema, ThreadIdSchema } from "@kraka/protocol";
const print = (r: unknown) => process.stdout.write(JSON.stringify(r) + "\n");
export async function terminalClient(
  kind: "open" | "list" | "attach",
  environment: EnvironmentId,
  endpoint: string,
  options: {
    thread?: string | undefined;
    terminal?: string | undefined;
    generation?: string | undefined;
    after?: string | undefined;
    cols?: string | undefined;
    rows?: string | undefined;
    commandId?: string | undefined;
  },
) {
  const threadId = v.parse(ThreadIdSchema, options.thread),
    subscriptionId = crypto.randomUUID();
  const grid = {
    cols: Number(options.cols ?? (kind === "attach" ? 120 : NaN)),
    rows: Number(options.rows ?? (kind === "attach" ? 40 : NaN)),
  };
  const open =
    kind === "attach"
      ? v.parse(TerminalAttachSchema, {
          threadId,
          terminalId: options.terminal,
          generation: options.generation,
          after: options.after,
          subscriptionId,
          streamId: 1,
          grid,
        })
      : null;
  const device = await openDeviceCredentials(clientDeviceFile());
  const done = Promise.withResolvers<void>(),
    cancelled = Promise.withResolvers<void>();
  const cancel = () => cancelled.resolve();
  let sealed: TerminalSession | null = null,
    through: string | undefined;
  let ackChain = Promise.resolve();
  const update = (e: TerminalUpdate) => {
    if (e.kind === "ended") {
      if (e.reason !== "clientClosed")
        done.reject(Error("Terminal subscription ended: " + e.reason));
      return;
    }
    if (e.kind === "state") {
      print({
        kind: "terminal.state",
        environmentId: environment,
        subscriptionId: e.subscriptionId,
        session: e.session,
      });
      if (e.session.kind === "exited" || e.session.kind === "lost") {
        sealed = e.session;
        if (through === sealed.head) cancel();
      }
      return;
    }
    print({ ...e.block, bytes: Buffer.from(e.bytes).toString("base64") });
    if (e.block.kind === "terminal.gap") return;
    const { next, ...address } = e.cursor;
    through = next;
    ackChain = ackChain
      .then(async () => {
        if (!client) throw Error("Terminal disconnected");
        const r = await client.request("terminal.ack", { ...address, through: next });
        if (r.kind !== "accepted") throw Error("Terminal acknowledgement rejected");
        if (sealed?.head === next) cancel();
      })
      .catch(done.reject);
  };
  let client: Awaited<ReturnType<typeof connectGitClient>> | undefined;
  try {
    const reg = device.load(environment);
    if (reg?.kind !== "registered") throw Error("CLI device is not registered");
    client = await connectGitClient(
      endpoint,
      {
        identity: reg.identity,
        principal: reg.principal,
        signer: { kind: "device", deviceId: device.deviceId, keyId: device.keyId },
        sign: device.sign,
      },
      () => {},
      false,
      update,
    );
    const socket = client;
    if (!open) {
      const payload =
        kind === "open" ? v.parse(TerminalOpenSchema, { threadId, grid }) : { threadId };
      const r = await socket.request("terminal." + kind, payload, options.commandId);
      print(r);
      if (r.kind !== "accepted") process.exitCode = 1;
      return;
    }
    let detached: Promise<void> | undefined;
    const detach = () =>
      (detached ??= (async () => {
        await ackChain;
        const r = await socket.request("terminal.detach", {
          threadId,
          terminalId: open.terminalId,
          generation: open.generation,
          subscriptionId,
        });
        if (r.kind !== "accepted") throw Error("Terminal detach rejected");
        print(r);
        done.resolve();
      })());
    const viewer = {
      threadId,
      terminalId: open.terminalId,
      generation: open.generation,
      subscriptionId,
    };
    // Another local command reaches this connection, which is the one that holds the viewer and any lease.
    const release = await ownDetach(subscriptionId, detach, (body) =>
      body.kind === "control"
        ? socket.request("terminal.control", viewer, body.commandId)
        : body.kind === "write"
          ? socket.request(
              "terminal.write",
              { ...viewer, lease: body.lease, bytes: body.bytes },
              body.commandId,
            )
          : socket.request(
              "terminal.resize",
              { ...viewer, grid: { cols: body.cols, rows: body.rows } },
              body.commandId,
            ),
    );
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    try {
      const r: CommandReceipt = await socket.request("terminal.attach", open, options.commandId);
      print(r);
      if (r.kind !== "accepted") {
        process.exitCode = 1;
        return;
      }
      await Promise.race([
        done.promise,
        cancelled.promise.then(detach),
        socket.disconnected.then(() => {
          throw Error("Terminal disconnected");
        }),
      ]);
    } finally {
      process.off("SIGINT", cancel);
      process.off("SIGTERM", cancel);
      await release();
    }
  } finally {
    if (client) {
      client.close();
      await client.disconnected;
    }
    device.close();
  }
}
