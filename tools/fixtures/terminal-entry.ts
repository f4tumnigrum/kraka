import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { runCommand } from "../../packages/daemon/src/commands/registry";
import { terminalObserver } from "../../packages/daemon/src/terminal/terminal-supervisor";
import { terminalInputObserver } from "../../packages/daemon/src/terminal/terminal-input";
import { writerStart } from "@kraka/environment";
import * as v from "valibot";
const pipe = process.env.KRAKA_FIXTURE_PIPE;
const verb = process.argv[2];
if (pipe && (verb === "start" || verb === "--fixture-producer")) {
  const socket = createConnection(pipe);
  const send = (event: object) => socket.write(JSON.stringify(event) + "\n");
  const reader = createInterface({ input: socket });
  if (verb === "--fixture-producer") {
    send({
      kind: "producer",
      pid: process.pid,
      startedAt: await writerStart(process.pid),
      cwd: process.cwd(),
    });
    // The shared-terminal cases also read what reaches this child through the PTY itself.
    const shared = process.argv[3] === "shared";
    const lines: string[] = [];
    // The runtime caches the size and refreshes it on SIGWINCH. Windows has no such signal here.
    const consoleGrid =
      shared && process.platform === "win32"
        ? (await import("./terminal-grid-windows")).consoleGrid
        : null;
    const grid = () => {
      const [cols, rows] = consoleGrid?.() ?? process.stdout.getWindowSize();
      return { kind: "grid", cols, rows };
    };
    const typed = shared ? createInterface({ input: process.stdin }) : null;
    typed?.on("line", (text) => {
      if (!/^\d{3} /.test(text)) return;
      lines.push(text);
      send({ kind: "line", text });
    });
    if (shared) process.stdout.on("resize", () => send(grid()));
    for await (const line of reader) {
      if (line === "finish") break;
      if (shared && line === "sample-grid") send(grid());
      else if (shared && line === "list-lines") send({ kind: "lines", lines });
      else {
        const text = line === "marker" ? readFileSync("marker.txt", "utf8") : line;
        process.stdout.write(text + "\n");
      }
    }
    typed?.close();
    if (shared) process.stdin.pause();
    socket.end();
    reader.close();
  } else {
    const handles = new Map<string, Bun.Terminal>();
    let launches = 0,
      writes = 0;
    terminalObserver.observe = (e) => {
      if (e.kind === "opened") {
        handles.set(e.session.terminalId, e.pty);
        send({ kind: e.kind, session: e.session, launches: ++launches, writes });
      } else if (e.kind === "headCommitted")
        send({ ...e, bytes: Buffer.from(e.bytes).toString("base64") });
      else send({ ...e, launches, writes });
    };
    terminalInputObserver.observe = (e) => {
      if (e.kind === "settled") send(e);
    };
    reader.on("line", (line) => {
      if (line === "stop") {
        socket.end();
        reader.close();
        process.emit("SIGTERM");
        return;
      }
      const [name, mode] = line.split(" ");
      const id = v.parse(v.pipe(v.string(), v.uuid()), name);
      const pty = handles.get(id);
      if (!pty) throw Error("No fixture terminal");
      pty.write(
        mode === "shared" ? "kraka --fixture-producer shared\r" : "kraka --fixture-producer\r",
      );
      send({ kind: "written", terminalId: id, launches, writes: ++writes });
    });
    socket.unref();
    send({ kind: "observer" });
    await runCommand(process.argv.slice(2));
  }
} else await runCommand(process.argv.slice(2));
