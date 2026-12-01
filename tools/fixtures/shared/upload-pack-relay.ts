import { chmodSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { Journal } from "./journal";

export async function startRelayController(dir: string) {
  const blocked = new Journal<Socket>();
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    socket.on("data", (text) => {
      if (String(text).includes("blocked")) blocked.push(socket);
    });
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
  });
  const listening = Promise.withResolvers<void>();
  server.once("error", listening.reject);
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Relay controller has no port");
  const slash = (path: string) => path.replaceAll("\\", "/");
  const script = join(dir, "upload-pack-relay.sh");
  writeFileSync(
    script,
    `#!/bin/sh\nexec '${slash(process.execPath)}' '${slash(import.meta.path)}' ${address.port} "$@"\n`,
  );
  chmodSync(script, 0o755);
  let seen = 0;
  return {
    options: ["--upload-pack", `'${slash(script)}'`],
    async blocked(ms = 30_000) {
      const socket = await blocked.until(() => true, seen, ms);
      seen = blocked.items.indexOf(socket) + 1;
      return { release: () => void socket.write("release\n") };
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

if (import.meta.main) {
  const [port, ...args] = process.argv.slice(2);
  const upload = Bun.spawn(["git", "upload-pack", ...args], {
    stdin: "inherit",
    stdout: "pipe",
    stderr: "inherit",
    env: process.env,
  });
  const controller = connect(Number(port), "127.0.0.1");
  controller.setEncoding("utf8");
  const released = Promise.withResolvers<void>();
  controller.on("data", (text) => {
    if (String(text).includes("release")) released.resolve();
  });
  controller.on("close", () => released.reject(Error("Relay controller left")));
  controller.on("error", () => {});
  const out = Bun.stdout.writer();
  const pack = Buffer.from("PACK");
  const held: Buffer[] = [];
  let tail = Buffer.alloc(0),
    state: "negotiating" | "holding" | "open" = "negotiating";
  void released.promise.then(
    () => {
      state = "open";
      for (const part of held.splice(0)) out.write(part);
      void out.flush();
    },
    () => process.exit(1),
  );
  for await (const chunk of upload.stdout) {
    let bytes = Buffer.from(chunk);
    if (state === "negotiating") {
      const found = Buffer.concat([tail, bytes]).indexOf(pack);
      if (found >= 0) {
        const cut = Math.max(0, found - tail.length - 5);
        out.write(bytes.subarray(0, cut));
        await out.flush();
        bytes = bytes.subarray(cut);
        state = "holding";
        controller.write("blocked\n");
      }
    }
    if (state === "holding") {
      held.push(bytes);
      continue;
    }
    tail = bytes.subarray(Math.max(0, bytes.length - 3));
    out.write(bytes);
    await out.flush();
  }
  await released.promise;
  await out.flush();
  controller.destroy();
  process.exit(await upload.exited);
}
