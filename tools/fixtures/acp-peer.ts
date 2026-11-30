import { createInterface } from "node:readline";
import * as v from "valibot";
import basic from "../../fixtures/executors/acp/basic-turn.jsonl" with { type: "text" };
import approval from "../../fixtures/executors/acp/command-approval.jsonl" with { type: "text" };
import { parseExecutorSample } from "../../packages/adapter-replay/src/recording";
const [control, scenario] = process.argv.slice(2);
if (!control || !scenario || new URL(control).hostname !== "127.0.0.1")
  throw Error("Expected loopback test controller and scenario");
const peer = crypto.randomUUID();
const sample = parseExecutorSample(scenario === "permission" ? approval : basic);
if (sample.header.sourceRevision !== "d3ac0e6" || sample.header.family !== "acp")
  throw Error("Wrong ACP fixture revision");
const frames = sample.frames;
function frame(index: number) {
  const value = frames[index - 1]?.frame;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Missing ACP fixture frame");
  return value;
}
const sessionId = v.parse(v.object({ result: v.object({ sessionId: v.string() }) }), frame(4))
  .result.sessionId;
async function event(kind: string, key: string | number, wire?: unknown) {
  const response = await fetch(control ?? "", {
    method: "POST",
    body: JSON.stringify({ peer, sessionId, kind, key, wire, scenario, cwd: process.cwd() }),
  });
  if (!response.ok) throw Error("Test controller closed");
  return response;
}
// In these scenarios the test controller owns every frame this peer writes.
const profiled = scenario.startsWith("profile-");
const scripted = scenario === "history" || scenario === "resume-only" || profiled;
const script = v.object({
  frames: v.array(v.unknown()),
  /** Starts the stdio MCP server a session named, as an ACP agent does. */
  spawn: v.optional(
    v.object({
      command: v.string(),
      args: v.array(v.string()),
      env: v.array(v.object({ name: v.string(), value: v.string() })),
    }),
  ),
  /** Lines for that MCP server's stdin. */
  mcp: v.optional(v.array(v.unknown())),
  done: v.optional(v.boolean()),
});
const write = (value: unknown) =>
  new Promise<void>((resolve, reject) =>
    process.stdout.write(JSON.stringify(value) + "\n", (error) =>
      error ? reject(error) : resolve(),
    ),
  );
type ToolServer = Bun.Subprocess<"pipe", "pipe", "ignore">;
const server: { child: ToolServer | null; lines: Promise<void> } = {
  child: null,
  lines: Promise.resolve(),
};
async function* lines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      yield buffer.slice(0, end).replace(/\r$/, "");
      buffer = buffer.slice(end + 1);
    }
  }
}
async function apply(reply: v.InferOutput<typeof script>) {
  for (const item of reply.frames) await write(item);
  if (reply.spawn && !server.child) {
    const child = Bun.spawn([reply.spawn.command, ...reply.spawn.args], {
      env: {
        ...process.env,
        ...Object.fromEntries(reply.spawn.env.map((entry) => [entry.name, entry.value])),
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    server.child = child;
    server.lines = (async () => {
      let n = 0;
      for await (const line of lines(child.stdout))
        if (line)
          await apply(v.parse(script, await (await event("mcp", ++n, JSON.parse(line))).json()));
    })().catch(() => {});
  }
  for (const line of reply.mcp ?? []) {
    server.child?.stdin.write(JSON.stringify(line) + "\n");
    await server.child?.stdin.flush();
  }
}
// The controller pushes frames that answer no line, such as a held reply or a notification.
const polling = profiled
  ? (async () => {
      for (let n = 1; ; n++) {
        const reply = v.parse(script, await (await event("poll", n)).json());
        await apply(reply);
        if (reply.done) return;
      }
    })().catch(() => {})
  : Promise.resolve();
const selected = Promise.withResolvers<void>();
const tasks: Promise<void>[] = [];
const schema = v.object({
  id: v.optional(v.union([v.number(), v.string()])),
  method: v.optional(v.string()),
  params: v.optional(v.unknown()),
  result: v.optional(v.unknown()),
});
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const raw = JSON.parse(line);
  const request = v.parse(schema, raw);
  const key = request.id ?? "notification";
  const answered = await event(request.method ?? "reply", key, raw);
  if (scripted) {
    await apply(v.parse(script, await answered.json()));
    continue;
  }
  if (request.method === "initialize") {
    // The client announces what it implements. The recorded sample predates compaction notices.
    const { clientCapabilities, ...rest } = v.parse(
      v.object({ protocolVersion: v.number(), clientCapabilities: v.unknown() }),
      request.params,
    );
    if (
      !Bun.deepEquals({ ...raw, params: { ...rest, clientCapabilities: {} } }, frame(1)) ||
      !Bun.deepEquals(clientCapabilities, { session: { compaction: {} } })
    )
      throw Error("Unexpected initialize");
    await write(frame(2));
  } else if (request.method === "session/new") {
    const p = v.parse(
      v.object({ cwd: v.string(), mcpServers: v.array(v.object({ name: v.string() })) }),
      request.params,
    );
    // The only server a session names is the environment's own tool relay.
    if (
      p.cwd !== process.cwd() ||
      !Bun.deepEquals(
        p.mcpServers.map((server) => server.name),
        ["kraka"],
      ) ||
      key !== 2
    )
      throw Error("Wrong session setup");
    await write(frame(4));
  } else if (request.method === "session/prompt") {
    if (!Bun.deepEquals(raw, frame(5))) throw Error("Unexpected prompt");
    const run = async () => {
      if (scenario === "authentication") {
        await write({
          jsonrpc: "2.0",
          id: key,
          error: {
            code: -32000,
            message: "private-fixture-marker-" + peer,
            data: { marker: "private-fixture-marker-" + peer },
          },
        });
        return;
      }
      if (scenario === "permission") {
        await write(frame(6));
        await write(frame(7));
        await event("permissionIssued", 91);
      }
      await event("terminalHeld", key);
      if (scenario === "permission") await selected.promise;
      const first = scenario === "permission" ? 9 : 6;
      for (let i = first; i <= 12; i++) await write(frame(i));
    };
    tasks.push(run());
    void tasks.at(-1)?.catch(() => {});
  } else if (request.id === 91 && request.result) {
    if (!Bun.deepEquals(raw, frame(8))) throw Error("Wrong permission option or typed ID");
    selected.resolve();
  }
}
selected.resolve();
await Promise.allSettled(tasks);
const child = server.child;
if (child) {
  void Promise.resolve(child.stdin.end()).catch(() => {});
  const timer = setTimeout(() => child.kill(), 3000);
  await child.exited;
  clearTimeout(timer);
  await server.lines;
}
if (profiled) {
  await event("closing", "closing");
  await polling;
}
await event("eof", "eof");
