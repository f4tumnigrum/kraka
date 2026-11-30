import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import { NativeSessionIdSchema } from "@kraka/protocol";
import type {
  AdapterCallResult,
  NativeDiscoveredMessage,
  NativeDiscoveredSession,
  NativeDiscoveryPage,
  NativeDiscoveryRequest,
} from "@kraka/environment";
import { claudeHistoryAction, claudeHistoryActionReply } from "./history-actions";
import {
  claudeHistoryCommand,
  claudeHistoryReply,
  type claudeHistoryRequest,
} from "./history-worker";

const pageSize = 50;
const row = v.object({
  type: v.picklist(["user", "assistant", "system"]),
  uuid: v.pipe(v.string(), v.minLength(1)),
  message: v.object({ content: v.union([v.string(), v.array(v.unknown())]) }),
  timestamp: v.optional(v.string()),
});
const textPart = v.object({ type: v.literal("text"), text: v.string() });
export const claudeHistoryUnscoped =
  "Claude history needs this instance's own configuration directory.";

/** Runs one history request under the instance's own account directory and returns its raw reply. */
export async function claudeHistoryProcess(configuration: string, request: object) {
  const json = JSON.stringify(request);
  const child = Bun.spawn(
    Bun.isStandaloneExecutable
      ? [process.execPath, claudeHistoryCommand, json]
      : [process.execPath, join(import.meta.dir, "history-entry.ts"), json],
    {
      // Only the instance's account directory reaches the reader.
      env: { CLAUDE_CONFIG_DIR: configuration },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 30_000,
    },
  );
  const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (code !== 0) return null;
  const reply: unknown = JSON.parse(output);
  return reply;
}
async function worker(
  configuration: string,
  request: v.InferInput<typeof claudeHistoryRequest>,
): Promise<v.InferOutput<typeof claudeHistoryReply> | null> {
  const parsed = v.safeParse(
    claudeHistoryReply,
    await claudeHistoryProcess(configuration, request),
  );
  return parsed.success ? parsed.output : null;
}
/** Null when the account directory is missing or the action could not be read back. */
export async function claudeHistoryAct(
  environment: Readonly<Record<string, string>>,
  request: v.InferInput<typeof claudeHistoryAction>,
) {
  const root = environment.CLAUDE_CONFIG_DIR;
  if (!root) return null;
  const configuration = await realpath(root).catch(() => null);
  if (!configuration) return null;
  const reply = await claudeHistoryProcess(configuration, request).catch(() => null);
  const parsed = v.safeParse(claudeHistoryActionReply, reply);
  return parsed.success ? parsed.output : null;
}
async function summary(
  configuration: string,
  directory: string,
  info: Extract<v.InferOutput<typeof claudeHistoryReply>, { kind: "sessions" }>["rows"][number],
) {
  const id = v.safeParse(NativeSessionIdSchema, info.sessionId);
  if (!id.success) return null;
  const cwd = info.cwd ?? directory;
  // The transcript sits under the account's project folder. The account root stands in when it is stored elsewhere.
  const file = join(
    configuration,
    "projects",
    cwd.replace(/[^a-zA-Z0-9]/g, "-"),
    `${id.output}.jsonl`,
  );
  const present = await stat(file).then(
    (s) => s.isFile(),
    () => false,
  );
  const session: NativeDiscoveredSession = {
    nativeSessionId: id.output,
    directory: cwd,
    historySource: present ? file : join(configuration, "projects"),
    title: info.customTitle || info.summary || null,
    createdAt: info.createdAt ?? null,
    updatedAt: info.lastModified ?? null,
  };
  return { session, size: info.fileSize ?? 0 };
}

/** Lists and reads this instance's sessions through the SDK's scoped history readers. */
export async function discoverClaudeHistory(
  environment: Readonly<Record<string, string>>,
  request: NativeDiscoveryRequest,
): Promise<AdapterCallResult<NativeDiscoveryPage>> {
  const rejected = (reason: "unsupported" | "invalidState" | "notFound", message: string) =>
    ({ kind: "rejected", reason, message }) as const;
  const root = environment.CLAUDE_CONFIG_DIR;
  if (!root) return rejected("unsupported", claudeHistoryUnscoped);
  const offset = request.cursor === null ? 0 : Number(request.cursor);
  if (!Number.isSafeInteger(offset) || offset < 0)
    return rejected("invalidState", "Invalid cursor");
  let configuration: string;
  try {
    configuration = await realpath(root);
  } catch {
    return rejected("invalidState", "Claude configuration directory is unavailable");
  }
  const account = new Bun.CryptoHasher("sha256").update(configuration).digest("hex");
  const reply = await worker(configuration, {
    directory: request.canonicalDirectory,
    session: request.session,
    offset,
    limit: pageSize,
  }).catch(() => null);
  if (!reply) return rejected("invalidState", "Claude history could not be read");
  const next = reply.more ? String(offset + pageSize) : null;
  if (reply.kind === "sessions") {
    const sessions: NativeDiscoveredSession[] = [];
    let skipped = 0,
      scannedBytes = 0;
    for (const info of reply.rows) {
      const item = await summary(configuration, request.canonicalDirectory, info);
      if (!item) {
        skipped++;
        continue;
      }
      scannedBytes += item.size;
      sessions.push(item.session);
    }
    return {
      kind: "ok",
      value: { kind: "sessions", account, sessions, skipped, scannedBytes, next },
    };
  }
  const item =
    reply.session && (await summary(configuration, request.canonicalDirectory, reply.session));
  if (!item || item.session.nativeSessionId !== request.session)
    return rejected("notFound", "Claude session is not in this project");
  const messages: NativeDiscoveredMessage[] = [];
  let skipped = 0;
  for (const raw of reply.rows) {
    const parsed = v.safeParse(row, raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const { type, uuid, message, timestamp } = parsed.output;
    if (type === "system") continue;
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content
            .flatMap((part) => {
              const p = v.safeParse(textPart, part);
              return p.success ? [p.output.text] : [];
            })
            .join("");
    // Tool calls and their results carry no visible conversation text.
    if (!text) continue;
    const at = timestamp === undefined ? Number.NaN : Date.parse(timestamp);
    messages.push({ id: uuid, role: type, text, at: Number.isSafeInteger(at) ? at : null });
  }
  return {
    kind: "ok",
    value: {
      kind: "messages",
      account,
      session: item.session,
      messages,
      skipped,
      scannedBytes: item.size,
      next,
    },
  };
}
