import { chmodSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { Journal } from "./route-network";

/**
 * A test's side of the relay. Git runs the returned upload-pack command in place of its own.
 * Each clone connects once, reports `blocked` when the pack is ready to leave, and waits.
 */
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
  // Git starts the upload-pack command through its shell on every platform.
  writeFileSync(
    script,
    `#!/bin/sh\nexec '${slash(process.execPath)}' '${slash(import.meta.path)}' ${address.port} "$@"\n`,
  );
  chmodSync(script, 0o755);
  let seen = 0;
  return {
    /** Options for `git clone`. The path is quoted for the shell Git hands the command to. */
    options: ["--upload-pack", `'${slash(script)}'`],
    /** The next clone whose pack is held on the relay's pipe. */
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
  // Without a controller nobody can release the pack. The clone fails instead of hanging.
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
      // The pack arrives in sideband packets: four length digits, the band byte, then the header.
      // Everything before that packet passes, so the client has shown the remote's progress.
      // A header that straddles two reads has already begun to leave, which holds it just as well.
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
  // The pack stays on this side until the controller lets it go, even after the sender has finished.
  await released.promise;
  await out.flush();
  controller.destroy();
  process.exit(await upload.exited);
}
