import { readFileSync } from "node:fs";

type Frame = { id?: number | string | null; method?: string; [key: string]: unknown };
type Row = { kind: string; direction?: string; frame?: Frame };

const path = process.argv[2];
if (!path) throw Error("Expected a fixture path");
const rows = readFileSync(path, "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line) as Row)
  .filter((row) => row.kind === "frame");
const used = new Set<number>();
const replies = new Map<string, () => void>();
const write = (frame: Frame) => process.stdout.write(JSON.stringify(frame) + "\n");

async function play(start: number, incoming: Frame) {
  for (let index = start + 1; index < rows.length; index++) {
    const row = rows[index];
    if (!row?.frame) continue;
    if (row.direction === "toExecutor") {
      if (row.frame.method !== undefined) return;
      used.add(index);
      const key = JSON.stringify(row.frame.id);
      await new Promise<void>((resolve) => replies.set(key, resolve));
      continue;
    }
    used.add(index);
    const frame = { ...row.frame };
    if (frame.method === undefined && frame.id === rows[start]?.frame?.id)
      frame.id = incoming.id ?? null;
    write(frame);
  }
}

let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += new TextDecoder().decode(chunk);
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!line.trim()) continue;
    const frame = JSON.parse(line) as Frame;
    if (frame.method === undefined) {
      const key = JSON.stringify(frame.id);
      replies.get(key)?.();
      replies.delete(key);
      continue;
    }
    const index = rows.findIndex(
      (row, at) =>
        !used.has(at) && row.direction === "toExecutor" && row.frame?.method === frame.method,
    );
    if (index < 0) {
      if (frame.id !== undefined)
        write({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "Not in fixture" } });
      continue;
    }
    used.add(index);
    void play(index, frame);
  }
}
