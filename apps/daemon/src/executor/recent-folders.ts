import { open, readdir, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import type { AdapterFamily, ProjectId, RecentFolder } from "@kraka/protocol";

export type HistorySource = {
  family: AdapterFamily;
  layout: "folderPerProject" | "dated";
  directory: string;
};
export type FolderBudget = { files: number; entries: number; ms: number; headBytes: number };
export const FOLDER_BUDGET: FolderBudget = {
  files: 400,
  entries: 20_000,
  ms: 1500,
  headBytes: 64 * 1024,
};

type Seen = { path: string; lastUsedAt: number; conversations: number; family: AdapterFamily };
type ProjectFolder = { cwd: string | null; lastUsedAt: number; conversations: number };
const cwdField = /[{,]\s*"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/;

export function cwdFrom(head: string) {
  const match = cwdField.exec(head);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(`"${match[1]}"`);
    return typeof value === "string" && isAbsolute(value) ? value : null;
  } catch {
    return null;
  }
}

async function readHead(path: string, bytes: number) {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await file.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await file.close();
  }
}

async function children(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function modified(path: string) {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
}

class Scan {
  files = 0;
  entries = 0;
  complete = true;
  private readonly deadline: number;
  constructor(
    readonly budget: FolderBudget,
    readonly now: () => number,
  ) {
    this.deadline = now() + budget.ms;
  }
  spent() {
    if (
      this.files >= this.budget.files ||
      this.entries >= this.budget.entries ||
      this.now() >= this.deadline
    ) {
      this.complete = false;
      return true;
    }
    return false;
  }
  async cwd(path: string) {
    this.files++;
    try {
      return cwdFrom(await readHead(path, this.budget.headBytes));
    } catch {
      return null;
    }
  }
}

export class RecentFolders {
  private readonly projectFolders = new Map<string, { mtimeMs: number; folder: ProjectFolder }>();
  private readonly fileFolders = new Map<string, string | null>();
  constructor(
    private readonly budget: FolderBudget = FOLDER_BUDGET,
    private readonly now: () => number = Date.now,
  ) {}

  private async perProject(source: HistorySource, scan: Scan, found: Seen[]) {
    const dated: { path: string; mtimeMs: number }[] = [];
    for (const entry of await children(source.directory)) {
      if (!entry.isDirectory()) continue;
      if (scan.spent()) break;
      scan.entries++;
      const path = join(source.directory, entry.name);
      const mtimeMs = await modified(path);
      if (mtimeMs !== null) dated.push({ path, mtimeMs });
    }
    dated.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const { path, mtimeMs } of dated) {
      if (scan.spent()) break;
      const cached = this.projectFolders.get(path);
      let folder = cached?.mtimeMs === mtimeMs ? cached.folder : null;
      if (!folder) {
        const sessions: { path: string; mtimeMs: number }[] = [];
        for (const file of await children(path)) {
          if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
          scan.entries++;
          const at = await modified(join(path, file.name));
          if (at !== null) sessions.push({ path: join(path, file.name), mtimeMs: at });
        }
        sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
        let cwd: string | null = null;
        for (const session of sessions.slice(0, 3)) {
          if (scan.spent()) break;
          cwd = await scan.cwd(session.path);
          if (cwd) break;
        }
        folder = {
          cwd,
          lastUsedAt: Math.round(sessions[0]?.mtimeMs ?? mtimeMs),
          conversations: sessions.length,
        };
        if (cwd || scan.complete) this.projectFolders.set(path, { mtimeMs, folder });
      }
      if (folder.cwd && folder.conversations)
        found.push({
          path: folder.cwd,
          lastUsedAt: folder.lastUsedAt,
          conversations: folder.conversations,
          family: source.family,
        });
    }
  }

  private async dated(source: HistorySource, scan: Scan, found: Seen[]) {
    const descending = async (directory: string) =>
      (await children(directory))
        .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => Number(b) - Number(a))
        .map((name) => join(directory, name));
    for (const year of await descending(source.directory))
      for (const month of await descending(year))
        for (const day of await descending(month)) {
          const files = (await children(day))
            .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
            .map((entry) => entry.name)
            .sort()
            .reverse();
          for (const name of files) {
            if (scan.spent()) return;
            scan.entries++;
            const path = join(day, name);
            const mtimeMs = await modified(path);
            if (mtimeMs === null) continue;
            let cwd = this.fileFolders.get(path);
            if (cwd === undefined) {
              cwd = await scan.cwd(path);
              this.fileFolders.set(path, cwd);
            }
            if (cwd)
              found.push({
                path: cwd,
                lastUsedAt: Math.round(mtimeMs),
                conversations: 1,
                family: source.family,
              });
          }
        }
  }

  async read(input: {
    sources: readonly HistorySource[];
    limit: number;
    excluded: readonly string[];
    projects: readonly { id: ProjectId; path: string }[];
    temporary?: readonly string[];
  }): Promise<{ folders: RecentFolder[]; complete: boolean }> {
    const scan = new Scan(this.budget, this.now);
    const found: Seen[] = [];
    const visited = new Set<string>();
    for (const source of input.sources) {
      if (visited.has(source.directory)) continue;
      visited.add(source.directory);
      if (source.layout === "dated") await this.dated(source, scan, found);
      else await this.perProject(source, scan, found);
    }
    const temporary = input.temporary ?? [
      tmpdir(),
      "/tmp",
      "/private/tmp",
      "/var/folders",
      "/private/var/folders",
    ];
    const resolvedTemporary = await Promise.all(
      temporary.map((path) => realpath(path).catch(() => path)),
    );
    const hidden = [...input.excluded, ...temporary, ...resolvedTemporary];
    const inside = (path: string, root: string) =>
      path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
    const merged = new Map<string, Seen & { families: Set<AdapterFamily> }>();
    for (const seen of found) {
      if (hidden.some((root) => inside(seen.path, root))) continue;
      const prior = merged.get(seen.path);
      if (prior) {
        prior.lastUsedAt = Math.max(prior.lastUsedAt, seen.lastUsedAt);
        prior.conversations += seen.conversations;
        prior.families.add(seen.family);
      } else merged.set(seen.path, { ...seen, families: new Set([seen.family]) });
    }
    const ranked = [...merged.values()]
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt || (a.path < b.path ? -1 : 1))
      .slice(0, input.limit);
    const folders = await Promise.all(
      ranked.map(async (folder): Promise<RecentFolder> => {
        const info = await stat(folder.path).catch(() => null);
        const exists = !!info?.isDirectory();
        const real = exists ? await realpath(folder.path).catch(() => folder.path) : folder.path;
        const project = input.projects.find((p) => p.path === folder.path || p.path === real);
        return {
          path: folder.path,
          lastUsedAt: folder.lastUsedAt,
          conversations: folder.conversations,
          families: [...folder.families].sort(),
          projectId: project?.id ?? null,
          exists,
          git: exists && (await stat(join(folder.path, ".git")).catch(() => null)) !== null,
        };
      }),
    );
    return { folders, complete: scan.complete };
  }
}
