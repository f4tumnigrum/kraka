import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { type FileEntry, type Trigger, triggerAt } from "@kraka/interface-core";

export interface SlashCommand {
  readonly name: string;
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly argument?: string;
  readonly run: (argument: string) => void | Promise<void>;
}

export interface FileHit {
  readonly path: string;
  readonly kind: "file" | "dir";
}

export interface FileSource {
  readonly scope: string;
  readonly list: (path: string) => Promise<readonly FileEntry[]>;
  readonly search?: (query: string) => Promise<readonly FileHit[]>;
}

export type Option =
  | { readonly key: string; readonly kind: "command"; readonly command: SlashCommand }
  | {
      readonly key: string;
      readonly kind: "dir" | "file";
      readonly name: string;
      readonly path: string;
    };

type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly entries: readonly FileEntry[] }
  | {
      readonly kind: "failed";
      readonly error: unknown;
    };

export type Status =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly error: unknown }
  | null;

const limit = 50;

function rank(name: string, needle: string): number | null {
  const lower = name.toLowerCase();
  if (needle === "") {
    return 0;
  }
  if (lower.startsWith(needle)) {
    return 0;
  }
  return lower.includes(needle) ? 1 : null;
}

function commandOptions(commands: readonly SlashCommand[], query: string): readonly Option[] {
  const needle = query.toLowerCase();
  return commands
    .map((command) => ({
      command,
      score:
        rank(command.name, needle) ?? (command.label.toLowerCase().includes(needle) ? 2 : null),
    }))
    .filter((entry): entry is { command: SlashCommand; score: number } => entry.score !== null)
    .sort((first, second) => first.score - second.score)
    .map(({ command }): Option => ({ key: `/${command.name}`, kind: "command", command }));
}

function folderOf(query: string): { readonly folder: string; readonly leaf: string } {
  const cut = query.lastIndexOf("/");
  return cut < 0
    ? { folder: "", leaf: query }
    : { folder: query.slice(0, cut), leaf: query.slice(cut + 1) };
}

function fileOptions(
  entries: readonly FileEntry[],
  folder: string,
  leaf: string,
): readonly Option[] {
  const needle = leaf.toLowerCase();
  return entries
    .filter((entry) => entry.denied !== true && entry.lossy !== true && entry.kind !== "other")
    .filter((entry) => !entry.name.startsWith(".") || leaf.startsWith("."))
    .map((entry) => ({ entry, score: rank(entry.name, needle) }))
    .filter((item): item is { entry: FileEntry; score: number } => item.score !== null)
    .sort(
      (first, second) =>
        first.score - second.score ||
        Number(second.entry.kind === "dir") - Number(first.entry.kind === "dir"),
    )
    .slice(0, limit)
    .map(({ entry }): Option => {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      const kind = entry.kind === "dir" ? "dir" : "file";
      return { key: `${kind}:${path}`, kind, name: entry.name, path };
    });
}

export interface Completion {
  readonly trigger: Trigger | null;
  readonly open: boolean;
  readonly options: readonly Option[];
  readonly highlighted: number;
  readonly status: Status;
  readonly move: (delta: number) => void;
  readonly hover: (index: number) => void;
  readonly dismiss: () => void;
}

export function useCompletion({
  draft,
  caret,
  commands,
  files,
}: {
  readonly draft: string;
  readonly caret: number | null;
  readonly commands: readonly SlashCommand[];
  readonly files: FileSource | null;
}): Completion {
  const [cache, setCache] = useState<{
    readonly scope: string | null;
    readonly listings: ReadonlyMap<string, Listing>;
  }>({
    scope: null,
    listings: new Map(),
  });
  const scope = files?.scope ?? null;
  const listings = cache.scope === scope ? cache.listings : new Map<string, Listing>();
  const [results, setResults] = useState<{
    readonly scope: string | null;
    readonly query: string;
    readonly hits: readonly FileHit[];
  } | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const found = caret === null ? null : triggerAt(draft, caret);
  const trigger =
    found === null ||
    (found.kind === "/" && commands.length === 0) ||
    (found.kind === "@" && files === null)
      ? null
      : found;
  const folder = trigger?.kind === "@" ? folderOf(trigger.query) : null;
  const path = folder?.folder ?? null;
  const listing = path === null ? undefined : listings.get(path);
  const wanted =
    path !== null && files !== null && listing === undefined && !path.split("/").includes("..");

  useEffect(() => {
    if (!wanted) {
      return;
    }
    const store = (entry: Listing): void => {
      setCache((current) =>
        current.scope === files.scope
          ? { scope: current.scope, listings: new Map(current.listings).set(path, entry) }
          : { scope: files.scope, listings: new Map([[path, entry]]) },
      );
    };
    store({ kind: "loading" });
    files.list(path).then(
      (entries) => {
        store({ kind: "ready", entries });
      },
      (error: unknown) => {
        store({ kind: "failed", error });
      },
    );
  }, [wanted, files, path]);

  const sought =
    trigger?.kind === "@" && !trigger.query.includes("/") && trigger.query.length > 0
      ? trigger.query
      : null;
  const search = files?.search;
  useEffect(() => {
    if (sought === null || search === undefined) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      search(sought).then(
        (hits) => {
          if (current) {
            setResults({ scope, query: sought, hits });
          }
        },
        () => undefined,
      );
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [sought, search, scope]);

  const anchor = trigger?.anchor ?? null;
  const query = trigger?.query ?? null;
  useEffect(() => {
    setHighlighted(0);
  }, [anchor, query]);
  useEffect(() => {
    if (anchor !== dismissed) {
      setDismissed(null);
    }
  }, [anchor, dismissed]);

  const listed =
    trigger === null
      ? []
      : trigger.kind === "/"
        ? commandOptions(commands, trigger.query)
        : folder !== null && listing?.kind === "ready"
          ? fileOptions(listing.entries, folder.folder, folder.leaf)
          : [];
  const deeper =
    sought === null || results === null || results.scope !== scope || results.query !== sought
      ? []
      : results.hits
          .filter((hit) => hit.path.includes("/"))
          .map(
            (hit): Option => ({
              key: `${hit.kind}:${hit.path}`,
              kind: hit.kind,
              name: hit.path.slice(hit.path.lastIndexOf("/") + 1),
              path: hit.path,
            }),
          );
  const options = deeper.length === 0 ? listed : [...listed, ...deeper].slice(0, limit);
  const status: Status =
    listing?.kind === "loading"
      ? { kind: "loading" }
      : listing?.kind === "failed"
        ? { kind: "failed", error: listing.error }
        : null;
  const open = trigger !== null && trigger.anchor !== dismissed;
  const bounded = options.length === 0 ? 0 : Math.min(highlighted, options.length - 1);

  return {
    trigger,
    open,
    options,
    highlighted: bounded,
    status,
    move: (delta) => {
      if (options.length > 0) {
        setHighlighted((bounded + delta + options.length) % options.length);
      }
    },
    hover: setHighlighted,
    dismiss: () => {
      setDismissed(trigger?.anchor ?? null);
    },
  };
}
