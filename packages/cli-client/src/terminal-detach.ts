import { createServer, connect } from "node:net";
import { join, dirname } from "node:path";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import * as v from "valibot";
import { clientDeviceFile } from "./identity";
const ownerSchema = v.strictObject({
  port: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
  token: v.pipe(v.string(), v.uuid()),
});
const pathFor = (id: string) =>
  join(
    dirname(clientDeviceFile()),
    "terminal-" + v.parse(v.pipe(v.string(), v.uuid()), id) + ".json",
  );
export async function ownDetach(id: string, detach: () => Promise<void>) {
  const token = crypto.randomUUID();
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.setTimeout(5000, () => socket.destroy());
    let line = "";
    socket.on("error", () => {});
    socket.on("data", (bytes) => {
      line += bytes;
      if (line === token + "\n")
        void detach().then(
          () => socket.end("detached\n"),
          () => socket.destroy(),
        );
      else if (line.includes("\n") || line.length > token.length) socket.destroy();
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
