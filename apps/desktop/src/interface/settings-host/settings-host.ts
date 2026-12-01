import { parseToCore, type Call, type FromCore } from "../settings-protocol";
import { Host } from "./host";

const port = process.parentPort;
let host: Promise<Host> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let refused = 0;

function send(message: FromCore): void {
  port.postMessage(message);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function enqueue(work: () => void | Promise<void>): void {
  queue = queue.then(work, work);
}

async function start(desk: string): Promise<void> {
  host ??= Host.open(desk);
  try {
    send({ kind: "ready", settings: (await host).settings });
  } catch (error) {
    process.stderr.write(`core: the desktop directory could not be opened: ${describe(error)}\n`);
    process.exit(1);
  }
}

async function answer(id: number, call: Call): Promise<void> {
  if (host === null) {
    send({ kind: "failure", id, reason: "the core host was asked before it was started" });
    return;
  }
  try {
    send({ kind: "result", id, value: await (await host).answer(call) });
  } catch (error) {
    send({ kind: "failure", id, reason: describe(error) });
  }
}

port.on("message", (event) => {
  const message = parseToCore(event.data);
  if (message === null) {
    refused += 1;
    process.stderr.write(`core: a message outside the table was dropped (${String(refused)})\n`);
    return;
  }
  switch (message.kind) {
    case "start":
      enqueue(() => start(message.desk));
      return;
    case "call":
      enqueue(() => answer(message.id, message.call));
      return;
    case "exit":
      enqueue(() => {
        send({ kind: "finished" });
      });
      return;
  }
});
