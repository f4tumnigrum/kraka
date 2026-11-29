import { open, readdir, realpath, stat } from "node:fs/promises";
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
import type { PiLaunch } from "./launch";

// The session file layout written by the Pi 1.6.0 SessionManager: one JSON header line, then a tree of entries.
const header = v.object({
  type: v.literal("session"),
  version: v.optional(v.number()),
  id: v.pipe(v.string(), v.uuid()),
  cwd: v.string(),
  timestamp: v.optional(v.string()),
});
const entry = v.object({
  type: v.string(),
  id: v.pipe(v.string(), v.minLength(1)),
  parentId: v.optional(v.nullable(v.string())),
  timestamp: v.optional(v.union([v.string(), v.number()])),
  message: v.optional(
    v.object({
      role: v.string(),
      content: v.union([v.string(), v.array(v.unknown())]),
      timestamp: v.optional(v.number()),
    }),
  ),
  name: v.optional(v.string()),
});
const textPart = v.object({ type: v.literal("text"), text: v.string() });
const pageSize = 50;

function milliseconds(raw: string | number | undefined) {
  const at = typeof raw === "string" ? Date.parse(raw) : raw;
  return typeof at === "number" && Number.isSafeInteger(at) && at >= 0 ? at : null;
}
async function firstLine(path: string) {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const end = buffer.subarray(0, bytesRead).indexOf(10);
    return end < 0 ? null : buffer.toString("utf8", 0, end);
  } finally {
    await file.close();
  }
}
async function sessionFiles(root: string) {
  const files: string[] = [];
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (item.isFile() && item.name.endsWith(".jsonl")) files.push(join(root, item.name));
    else if (item.isDirectory())
      for (const child of await readdir(join(root, item.name), { withFileTypes: true }))
        if (child.isFile() && child.name.endsWith(".jsonl"))
          files.push(join(root, item.name, child.name));
  }
  return files.sort();
}
async function readHeader(path: string) {
  try {
    const line = await firstLine(path);
    const parsed = line === null ? null : v.safeParse(header, JSON.parse(line));
    return parsed?.success ? parsed.output : null;
  } catch {
    return null;
  }
}
async function samePlace(a: string, b: string) {
  try {
    return (await realpath(a)) === (await realpath(b));
  } catch {
    return false;
  }
}
async function summary(path: string, head: v.InferOutput<typeof header>, title: string | null) {
  const info = await stat(path);
  const session: NativeDiscoveredSession = {
    nativeSessionId: v.parse(NativeSessionIdSchema, head.id),
    directory: head.cwd,
    historySource: path,
    title,
    createdAt: milliseconds(head.timestamp),
    updatedAt: Math.trunc(info.mtimeMs),
  };
  return { session, size: info.size };
}

/** Read-only listing and reading of this instance's session directory. The files are never opened for writing. */
export async function discoverPiHistory(
  launch: PiLaunch,
  request: NativeDiscoveryRequest,
): Promise<AdapterCallResult<NativeDiscoveryPage>> {
  const rejected = (reason: "invalidState" | "notFound", message: string) =>
    ({ kind: "rejected", reason, message }) as const;
  if (request.canonicalDirectory !== launch.cwd)
    return rejected("invalidState", "Pi was probed in another directory");
  const from = request.cursor === null ? 0 : Number(request.cursor);
  if (!Number.isSafeInteger(from) || from < 0) return rejected("invalidState", "Invalid cursor");
  let account: string, files: string[];
  try {
    account = new Bun.CryptoHasher("sha256")
      .update(await realpath(launch.accountDirectory))
      .digest("hex");
    files = await sessionFiles(await realpath(launch.sessionDirectory));
  } catch {
    return rejected("invalidState", "Pi account or session directory is unavailable");
  }
  if (request.session === null) {
    const sessions: NativeDiscoveredSession[] = [];
    let skipped = 0,
      scannedBytes = 0;
    const window = files.slice(from, from + pageSize);
    for (const path of window) {
      const head = await readHeader(path);
      if (!head) {
        skipped++;
        continue;
      }
      // The header names the directory the session ran in. Other projects stay out of this listing.
      if (!(await samePlace(head.cwd, launch.cwd))) continue;
      const row = await summary(path, head, null);
      scannedBytes += row.size;
      sessions.push(row.session);
    }
    return {
      kind: "ok",
      value: {
        kind: "sessions",
        account,
        sessions,
        skipped,
        scannedBytes,
        next: from + pageSize < files.length ? String(from + pageSize) : null,
      },
    };
  }
  for (const path of files) {
    const head = await readHeader(path);
    if (head?.id !== request.session) continue;
    if (!(await samePlace(head.cwd, launch.cwd)))
      return rejected("notFound", "Pi session belongs to another directory");
    const lines = (await Bun.file(path).text()).split("\n").slice(1);
    const entries = new Map<string, v.InferOutput<typeof entry>>();
    let skipped = 0,
      leaf: string | null = null,
      title: string | null = null;
    for (const line of lines) {
      if (!line.trim()) continue;
      let parsed: ReturnType<typeof v.safeParse<typeof entry>>;
      try {
        parsed = v.safeParse(entry, JSON.parse(line));
      } catch {
        skipped++;
        continue;
      }
      if (!parsed.success) {
        skipped++;
        continue;
      }
      entries.set(parsed.output.id, parsed.output);
      leaf = parsed.output.id;
      if (parsed.output.type === "session_info" && parsed.output.name) title = parsed.output.name;
    }
    // Entries append in write order and can include abandoned branches. The active branch runs from the last entry to the root.
    const branch: v.InferOutput<typeof entry>[] = [];
    const visited = new Set<string>();
    for (let id = leaf; id && !visited.has(id); id = entries.get(id)?.parentId ?? null) {
      visited.add(id);
      const item = entries.get(id);
      if (!item) break;
      branch.push(item);
    }
    const messages: NativeDiscoveredMessage[] = [];
    for (const item of branch.reverse()) {
      const message = item.message;
      if (item.type !== "message" || !message) continue;
      if (message.role !== "user" && message.role !== "assistant") continue;
      const text =
        typeof message.content === "string"
          ? message.content
          : message.content
              .flatMap((part) => {
                const p = v.safeParse(textPart, part);
                return p.success ? [p.output.text] : [];
              })
              .join("");
      if (!text) continue;
      messages.push({
        id: item.id,
        role: message.role,
        text,
        at: milliseconds(item.timestamp) ?? milliseconds(message.timestamp),
      });
    }
    const row = await summary(path, head, title);
    return {
      kind: "ok",
      value: {
        kind: "messages",
        account,
        session: row.session,
        messages: messages.slice(from, from + pageSize),
        skipped: from === 0 ? skipped : 0,
        scannedBytes: row.size,
        next: from + pageSize < messages.length ? String(from + pageSize) : null,
      },
    };
  }
  return rejected("notFound", "Pi session is not in this instance's directory");
}
