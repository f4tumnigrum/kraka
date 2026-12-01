import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import { Journal } from "../shared/journal";

export type SeedMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
};
export type SeedSession = { id: string; place: "selected" | "other"; messages: SeedMessage[] };
export type Family = "codex" | "claude-code" | "pi" | "acp";
const start = Date.UTC(2026, 0, 2, 3, 4, 5);

/** Two turns of visible text. Each family gets its own native message IDs. */
function conversation(ids: readonly [string, string, string, string], label: string) {
  const texts = [
    `Plan the ${label} release notes`,
    `The ${label} draft is ready.`,
    `Shorten the ${label} summary`,
    `The ${label} summary is two lines.`,
  ];
  const offsets = [0, 1000, 60_000, 61_000];
  return ids.map((id, i): SeedMessage => {
    const text = texts[i],
      offset = offsets[i];
    if (text === undefined || offset === undefined) throw Error("Missing seed text");
    return { id, role: i % 2 ? "assistant" : "user", text, at: start + offset };
  });
}
// The selected Codex ID is the thread in the first-party app-server v2 recording at bb5b9c6.
export const seeds: Record<Family, [SeedSession, SeedSession]> = {
  codex: [
    {
      id: "019b76da-a800-7000-8000-000000010001",
      place: "selected",
      messages: conversation(["cx-u1", "cx-a1", "cx-u2", "cx-a2"], "codex"),
    },
    {
      id: "019b76da-a800-7000-8000-00000001ffff",
      place: "other",
      messages: conversation(["cy-u1", "cy-a1", "cy-u2", "cy-a2"], "other codex"),
    },
  ],
  "claude-code": [
    {
      id: "4f0c2a8e-6b1d-4c3a-9e5f-7a8b9c0d1e21",
      place: "selected",
      messages: conversation(
        [
          "10000000-0000-4000-8000-000000000001",
          "10000000-0000-4000-8000-000000000002",
          "10000000-0000-4000-8000-000000000003",
          "10000000-0000-4000-8000-000000000004",
        ],
        "claude",
      ),
    },
    {
      id: "4f0c2a8e-6b1d-4c3a-9e5f-7a8b9c0d1e22",
      place: "other",
      messages: conversation(
        [
          "20000000-0000-4000-8000-000000000001",
          "20000000-0000-4000-8000-000000000002",
          "20000000-0000-4000-8000-000000000003",
          "20000000-0000-4000-8000-000000000004",
        ],
        "other claude",
      ),
    },
  ],
  pi: [
    {
      id: "7d1e2f3a-4b5c-4d6e-8f70-112233445501",
      place: "selected",
      messages: conversation(["a1b2c301", "a1b2c302", "a1b2c303", "a1b2c304"], "pi"),
    },
    {
      id: "7d1e2f3a-4b5c-4d6e-8f70-112233445502",
      place: "other",
      messages: conversation(["d4e5f601", "d4e5f602", "d4e5f603", "d4e5f604"], "other pi"),
    },
  ],
  acp: [
    {
      id: "acp-session-selected",
      place: "selected",
      messages: conversation(["acp-u1", "acp-a1", "acp-u2", "acp-a2"], "acp"),
    },
    {
      id: "acp-session-other",
      place: "other",
      messages: conversation(["acq-u1", "acq-a1", "acq-u2", "acq-a2"], "other acp"),
    },
  ],
};
const digest = (path: string) =>
  new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

/** Writes every native history file, makes it read-only and records its digest before any source opens. */
export function seedNativeHistory(root: string) {
  const make = (name: string) => {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    return realpathSync.native(path);
  };
  const selected = make("project"),
    other = make("other-project"),
    alias = join(root, "project-alias");
  // A junction needs no privilege on native Windows, where a directory symlink can be refused.
  symlinkSync(selected, alias, process.platform === "win32" ? "junction" : "dir");
  const cwd = (session: SeedSession) => (session.place === "selected" ? selected : other);
  const files: string[] = [];
  const write = (path: string, text: string) => {
    writeFileSync(path, text);
    chmodSync(path, 0o444);
    files.push(path);
    return path;
  };
  const iso = (at: number) => new Date(at).toISOString();

  const codexHome = make("codex-home"),
    codexThreads = seeds.codex.map((session) => {
      const first = session.messages[0];
      if (!first) throw Error("Empty Codex seed");
      const turns = [0, 2].map((index) => {
        const user = session.messages[index],
          agent = session.messages[index + 1];
        if (!user || !agent) throw Error("Incomplete Codex turn");
        return {
          id: `${session.id}-turn-${index / 2 + 1}`,
          status: "completed",
          startedAt: user.at / 1000,
          completedAt: agent.at / 1000,
          items: [
            { type: "userMessage", id: user.id, content: [{ type: "text", text: user.text }] },
            { type: "reasoning", id: `${user.id}-thought`, summary: [], content: [] },
            { type: "agentMessage", id: agent.id, text: agent.text },
          ],
        };
      });
      const path = write(
        join(codexHome, `rollout-${session.id}.jsonl`),
        `${turns.map((turn) => JSON.stringify(turn)).join("\n")}\n`,
      );
      return {
        id: session.id,
        cwd: cwd(session),
        path,
        preview: first.text,
        modelProvider: "openai",
        createdAt: first.at / 1000,
        updatedAt: (session.messages.at(-1)?.at ?? first.at) / 1000,
        turns,
      };
    });
  const codexSeed = write(
    join(codexHome, "native-history.json"),
    JSON.stringify({ threads: codexThreads }),
  );

  const claudeAccount = make("claude-account");
  for (const session of seeds["claude-code"]) {
    const directory = join(claudeAccount, "projects", cwd(session).replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(directory, { recursive: true });
    let parent: string | null = null;
    const lines = session.messages.map((message) => {
      const line = {
        parentUuid: parent,
        isSidechain: false,
        userType: "external",
        cwd: cwd(session),
        sessionId: session.id,
        version: "2.1.332",
        gitBranch: "",
        type: message.role,
        message:
          message.role === "user"
            ? { role: "user", content: message.text }
            : {
                id: `msg_${message.id.slice(-4)}`,
                type: "message",
                role: "assistant",
                model: "fixture-model",
                content: [{ type: "text", text: message.text }],
              },
        uuid: message.id,
        timestamp: iso(message.at),
      };
      parent = message.id;
      return JSON.stringify(line);
    });
    write(join(directory, `${session.id}.jsonl`), `${lines.join("\n")}\n`);
  }

  const piAccount = make("pi-account"),
    piSessions = make("pi-sessions");
  for (const session of seeds.pi) {
    const first = session.messages[0];
    if (!first) throw Error("Empty Pi seed");
    let parent: string | null = null;
    const lines = [
      JSON.stringify({
        type: "session",
        version: 3,
        id: session.id,
        timestamp: iso(first.at),
        cwd: cwd(session),
      }),
      ...session.messages.map((message) => {
        const line = {
          type: "message",
          id: message.id,
          parentId: parent,
          timestamp: iso(message.at),
          message: {
            role: message.role,
            content: [{ type: "text", text: message.text }],
            timestamp: message.at,
          },
        };
        parent = message.id;
        return JSON.stringify(line);
      }),
    ];
    write(
      join(piSessions, `${iso(first.at).replaceAll(":", "-")}_${session.id}.jsonl`),
      `${lines.join("\n")}\n`,
    );
  }

  const digests = new Map(files.map((path) => [path, digest(path)]));
  return {
    selected,
    other,
    alias,
    codexSeed,
    claudeAccount,
    piAccount,
    piSessions,
    cwd,
    digests,
    /** Compares every seeded file with the digest recorded before any source was opened. */
    unchanged: () => [...digests].every(([path, expected]) => digest(path) === expected),
    /** Removal on Windows refuses read-only files. */
    release() {
      for (const path of files) chmodSync(path, 0o644);
    },
  };
}

const entry = v.object({
  peer: v.string(),
  kind: v.string(),
  key: v.union([v.string(), v.number()]),
  wire: v.optional(v.unknown()),
  scenario: v.optional(v.string()),
  cwd: v.optional(v.string()),
});
const listParams = v.object({
  params: v.object({ cwd: v.optional(v.string()), cursor: v.optional(v.string()) }),
});
const loadParams = v.object({ params: v.object({ sessionId: v.string(), cwd: v.string() }) });
/** Owns every history frame the scripted ACP peer writes and records each request it reads. */
export function acpHistoryControl(directory: (session: SeedSession) => string) {
  const ledger = new Journal<v.InferOutput<typeof entry>>();
  const reply = (id: string | number, result: unknown) => ({ jsonrpc: "2.0", id, result });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const item = v.parse(entry, await request.json());
      ledger.push(item);
      const frames: unknown[] = [];
      if (item.kind === "initialize")
        frames.push(
          reply(item.key, {
            protocolVersion: 1,
            agentCapabilities:
              item.scenario === "resume-only"
                ? { sessionCapabilities: { resume: {} } }
                : { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
            agentInfo: { name: "fixture-acp", version: "1.0.0" },
          }),
        );
      else if (item.kind === "session/list" && item.scenario === "history") {
        const { cursor } = v.parse(listParams, item.wire).params;
        const at = cursor === undefined ? 0 : Number(cursor);
        const session = seeds.acp[at];
        frames.push(
          reply(item.key, {
            sessions: session
              ? [
                  {
                    sessionId: session.id,
                    cwd: directory(session),
                    title: session.messages[0]?.text ?? null,
                    updatedAt: new Date(session.messages.at(-1)?.at ?? start).toISOString(),
                  },
                ]
              : [],
            ...(at + 1 < seeds.acp.length ? { nextCursor: String(at + 1) } : {}),
          }),
        );
      } else if (item.kind === "session/load" && item.scenario === "history") {
        const { sessionId } = v.parse(loadParams, item.wire).params;
        // The text arrives in two chunks, as a replay of streamed output does.
        for (const message of seeds.acp.find((s) => s.id === sessionId)?.messages ?? [])
          for (const text of [message.text.slice(0, 5), message.text.slice(5)])
            frames.push({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId,
                update: {
                  sessionUpdate:
                    message.role === "user" ? "user_message_chunk" : "agent_message_chunk",
                  content: { type: "text", text },
                  messageId: message.id,
                },
              },
            });
        frames.push(reply(item.key, {}));
      } else if (typeof item.key === "number" && item.kind !== "reply" && item.kind !== "eof")
        frames.push({
          jsonrpc: "2.0",
          id: item.key,
          error: { code: -32601, message: "Method not found" },
        });
      return Response.json({ frames });
    },
  });
  return {
    ledger,
    url: server.url.href,
    count: (kind: string) => ledger.items.filter((e) => e.kind === kind).length,
    async close() {
      await server.stop(true);
    },
  };
}
