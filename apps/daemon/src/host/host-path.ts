import { readFile, rename, writeFile } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import * as v from "valibot";

const RememberedSchema = v.object({ entries: v.array(v.string()), captured: v.boolean() });
const marker = "__KRAKA_LOGIN_PATH__";

const entriesOf = (path: string | undefined | null) =>
  (path ?? "").split(delimiter).filter((entry) => entry !== "" && isAbsolute(entry));

async function remembered(file: string) {
  const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const parsed = text === null ? null : v.safeParse(RememberedSchema, JSON.parse(text));
  return parsed?.success
    ? {
        entries: parsed.output.entries.filter((entry) => isAbsolute(entry)),
        captured: parsed.output.captured,
      }
    : { entries: [], captured: false };
}

export async function loginShellPath(
  signal?: AbortSignal,
  shell = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/sh"),
) {
  if (process.platform === "win32" || !isAbsolute(shell)) return null;
  const child = Bun.spawn([shell, "-l", "-i", "-c", `printf '\\n${marker}%s\\n' "$PATH"`], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 5000,
    ...(signal ? { signal } : {}),
  });
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) return null;
  const line = out.split("\n").find((text) => text.startsWith(marker));
  return line ? line.slice(marker.length) : null;
}

export async function settleHostPath(
  directory: string,
  current: string | undefined,
  login?: () => Promise<string | null>,
) {
  const file = join(directory, "host-path.json");
  const known = await remembered(file);
  const shell = !known.captured && login ? await login().catch(() => null) : null;
  const merged = [...new Set([...entriesOf(current), ...known.entries, ...entriesOf(shell)])];
  const record = { entries: merged, captured: known.captured || shell !== null };
  if (JSON.stringify(record) !== JSON.stringify(known)) {
    const staged = `${file}.${process.pid}.tmp`;
    await writeFile(staged, JSON.stringify(record), { mode: 0o600 });
    await rename(staged, file);
  }
  return merged.join(delimiter);
}
