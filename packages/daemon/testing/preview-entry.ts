import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import * as v from "valibot";
import { AttemptIdSchema } from "@kraka/protocol";
import { runCommand } from "../src/commands/registry";
import { terminalObserver } from "../src/terminal/terminal-supervisor";
import { nativeEvent } from "../../adapter-replay/testing/executor-tool-family";
import { previewFamilyEvents } from "./preview-family";
import { installPreviewHostControls, previewHostOrders } from "./preview-actions-control";
import { previewActionsPage } from "../../../tools/fixtures/shared/preview-actions-page";

const pipe = process.env.KRAKA_FIXTURE_PIPE;
const [verb, ...rest] = process.argv.slice(2);
const cookieOf = (header: string | null) => /(?:^|;\s*)fixture=([^;]*)/.exec(header ?? "")?.[1];

function coordinator() {
  if (!pipe) throw Error("Expected the fixture coordinator pipe");
  const socket = createConnection(pipe);
  const lines = createInterface({ input: socket });
  socket.on("error", () => process.exit(1));
  return {
    socket,
    send: (event: object) => socket.write(JSON.stringify(event) + "\n"),
    lines,
    end() {
      lines.close();
      socket.end();
    },
  };
}

if (verb === "--fixture-listener") {
  // The terminal's startup command runs this as the shell's child.
  const marker = rest[0] ?? "service";
  const link = coordinator();
  let color = "rgb(255, 255, 255)";
  let changed = Promise.withResolvers<string>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const cookie = cookieOf(request.headers.get("cookie")) ?? null;
      if (url.pathname === "/color") return new Response(await changed.promise);
      if (url.pathname === "/signal") {
        link.send({
          kind: "page",
          marker,
          path: url.searchParams.get("path"),
          instance: url.searchParams.get("instance"),
          width: Number(url.searchParams.get("width")),
          height: Number(url.searchParams.get("height")),
          cookie: url.searchParams.get("cookie") || null,
          color: url.searchParams.get("color"),
        });
        return new Response(null, { status: 204 });
      }
      if (url.pathname === "/event") {
        // The actions page reports each of its DOM events here, in the order they happened.
        link.send({ kind: "dom", marker, detail: await request.json() });
        return new Response(null, { status: 204 });
      }
      const instance = crypto.randomUUID();
      link.send({ kind: "request", marker, path: url.pathname + url.search, instance, cookie });
      if (url.pathname === "/actions")
        return new Response(previewActionsPage(marker, color), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      const prime = url.searchParams.get("cookie");
      const facts = JSON.stringify({ path: url.pathname + url.search, instance });
      return new Response(
        `<!doctype html><title>${marker} ${url.pathname}</title><body style="margin:0;background:${color}"><main data-marker="${marker}" data-instance="${instance}">${marker}</main><script>
const facts=${facts};
const report=()=>fetch("/signal?"+new URLSearchParams({...facts,width:innerWidth,height:innerHeight,cookie:(document.cookie.match(/(?:^|;\\s*)fixture=([^;]*)/)||[])[1]||"",color:document.body.style.background}));
addEventListener("resize",report);report();
(async()=>{for(;;){document.body.style.background=await(await fetch("/color")).text();report();}})();
</script>`,
        {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            ...(prime ? { "set-cookie": `fixture=${prime}; Path=/; SameSite=Lax` } : {}),
          },
        },
      );
    },
  });
  link.send({ kind: "listening", role: "http", marker, port: server.port, pid: process.pid });
  for await (const line of link.lines) {
    if (line === "finish") break;
    if (!line.startsWith("color ")) continue;
    color = line.slice(6);
    changed.resolve(color);
    changed = Promise.withResolvers<string>();
  }
  await server.stop(true);
  link.end();
} else if (verb === "--fixture-executor") {
  // The fixture family runs this as the attempt's executor process.
  const link = coordinator();
  // A TCP listener that never returns HTTP. Its two behaviours are chosen by the request, so
  // what the browser reports does not depend on when a close or a reset reaches it:
  // - any path: read the whole request head, answer with bytes that are not HTTP, then close;
  // - a path under /silent: read the whole request head, then neither answer nor close.
  // A connection that sends no request, such as the browser's spare one, is left alone.
  const notHttp = new Uint8Array([0x00, 0x01, 0x02, 0x6b, 0x72, 0x0a]);
  let accepted = 0;
  let held = 0;
  const server = Bun.listen<{ head: string; settled: boolean }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { head: "", settled: false };
      },
      data(socket, chunk) {
        const state = socket.data;
        if (state.settled) return;
        state.head += Buffer.from(chunk).toString("latin1");
        if (!state.head.includes("\r\n\r\n")) return;
        state.settled = true;
        const path = state.head.split(" ", 2)[1] ?? "";
        if (path.startsWith("/silent")) {
          link.send({ kind: "held", attempt: rest[0], count: ++held, path });
          return;
        }
        link.send({ kind: "accepted", attempt: rest[0], count: ++accepted, path });
        socket.end(notHttp);
      },
    },
  });
  link.send({
    kind: "listening",
    role: "raw",
    attempt: rest[0],
    port: server.port,
    pid: process.pid,
  });
  // The daemon ends this process. A closed coordinator means the case is over.
  link.lines.on("close", () => process.exit(0));
} else {
  if (pipe && (verb === "start" || verb === "daemon")) {
    const link = coordinator();
    const terminals = new Map<string, Bun.Terminal>();
    terminalObserver.observe = (event) => {
      if (event.kind !== "opened") return;
      terminals.set(event.session.terminalId, event.pty);
      link.send({ kind: "opened", session: event.session });
    };
    previewFamilyEvents.publish = (raw) => {
      const { event, attempt, tools } = raw as {
        event?: unknown;
        attempt?: unknown;
        tools?: unknown;
      };
      link.send({ kind: "family", event, attempt, tools });
    };
    const hostOrder = installPreviewHostControls((event) => link.send(event));
    const order = v.variant("op", [
      ...previewHostOrders,
      v.object({ op: v.literal("stop") }),
      v.object({ op: v.literal("startup"), terminalId: v.string(), command: v.string() }),
      v.object({ op: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
    ]);
    link.lines.on("line", (line) => {
      const message = v.parse(order, JSON.parse(line));
      if (message.op === "stop") {
        link.end();
        process.emit("SIGTERM");
      } else if (message.op === "startup") {
        const terminal = terminals.get(message.terminalId);
        if (!terminal) throw Error("No fixture terminal");
        terminal.write(message.command + "\r");
      } else if (message.op === "finish") nativeEvent(message.attempt, "finish", message.text);
      else hostOrder(message);
    });
    // Shutdown must not wait for the coordinator to hang up.
    link.socket.unref();
    link.send({ kind: "observer", pid: process.pid });
  }
  await runCommand(process.argv.slice(2));
}
