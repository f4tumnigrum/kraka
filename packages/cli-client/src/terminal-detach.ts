import { createServer, connect } from "node:net";
import { join, dirname } from "node:path";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import * as v from "valibot";
import { CommandReceiptSchema, type CommandReceipt } from "@kraka/protocol";
import { clientDeviceFile } from "./identity";
/** What another local process may ask the attach process to sign on its own connection. */
export const terminalOwnerRequestSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("control"), commandId: v.optional(v.string()) }),
  v.strictObject({
    kind: v.literal("write"),
    lease: v.string(),
    bytes: v.string(),
    commandId: v.optional(v.string()),
  }),
  v.strictObject({
    kind: v.literal("resize"),
    cols: v.number(),
    rows: v.number(),
    commandId: v.optional(v.string()),
  }),
]);
export type TerminalOwnerRequest = v.InferOutput<typeof terminalOwnerRequestSchema>;
const requestLimit = 256 * 1024;
const ownerSchema = v.strictObject({
  port: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
  token: v.pipe(v.string(), v.uuid()),
});
const pathFor = (id: string) =>
  join(
    dirname(clientDeviceFile()),
    "terminal-" + v.parse(v.pipe(v.string(), v.uuid()), id) + ".json",
  );
export async function ownDetach(
  id: string,
  detach: () => Promise<void>,
  request?: (body: TerminalOwnerRequest) => Promise<CommandReceipt>,
) {
  const token = crypto.randomUUID();
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.setTimeout(5000, () => socket.destroy());
    let line = "",
      answered = false;
    socket.on("error", () => {});
    socket.on("data", (bytes) => {
      line += bytes;
      if (answered || line.length > requestLimit) return void socket.destroy();
      if (!line.includes("\n")) return;
      answered = true;
      if (line === token + "\n")
        void detach().then(
          () => socket.end("detached\n"),
          () => socket.destroy(),
        );
      else if (request && line.startsWith(token + " ") && line.endsWith("\n"))
        void Promise.resolve()
          .then(() =>
            request(v.parse(terminalOwnerRequestSchema, JSON.parse(line.slice(token.length + 1)))),
          )
          .then(
            (receipt) => socket.end(JSON.stringify(receipt) + "\n"),
            () => socket.destroy(),
          );
      else socket.destroy();
    });
  });
  const listening = Promise.withResolvers<void>();
  server.once("error", listening.reject);
  server.listen(0, "127.0.0.1", () => listening.resolve());
  await listening.promise;
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No detach endpoint");
    writeFileSync(pathFor(id), JSON.stringify({ token, port: address.port }), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (e) {
    server.close();
    throw e;
  }
  return async () => {
    unlinkSync(pathFor(id));
    await new Promise<void>((r) => server.close(() => r()));
  };
}
export async function detachTerminal(id: string) {
  const { port, token } = v.parse(ownerSchema, JSON.parse(readFileSync(pathFor(id), "utf8")));
  await new Promise<void>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(token + "\n"));
    socket.setEncoding("utf8");
    let reply = "";
    socket.on("data", (b) => {
      reply += b;
      if (reply.length > 16) socket.destroy();
    });
    socket.on("error", reject);
    socket.on("close", () => {
      if (reply === "detached\n") resolve();
      else reject(Error("Detach unconfirmed"));
    });
  });
}
/** Ask the process that owns this attachment to sign one terminal request on its connection. */
export async function requestTerminal(id: string, body: TerminalOwnerRequest) {
  const { port, token } = v.parse(ownerSchema, JSON.parse(readFileSync(pathFor(id), "utf8")));
  const reply = await new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () =>
      socket.write(token + " " + JSON.stringify(body) + "\n"),
    );
    socket.setEncoding("utf8");
    let text = "";
    socket.on("data", (b) => {
      text += b;
      if (text.length > requestLimit) socket.destroy();
    });
    socket.on("error", reject);
    socket.on("close", () => {
      if (text.endsWith("\n")) resolve(text);
      else reject(Error("Terminal request unconfirmed"));
    });
  });
  return v.parse(CommandReceiptSchema, JSON.parse(reply));
}
