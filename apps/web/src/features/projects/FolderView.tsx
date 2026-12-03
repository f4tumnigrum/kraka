import {
  type FolderEntry,
  type FolderPurpose,
  completeFolder,
  crumbsOf,
  folderVerdict,
  parentOf,
  rankFolders,
  tildePath,
  typedPath,
  withSeparator,
} from "@kraka/interface-core";
import { CornerLeftUp, Folder, GitBranch } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { PaletteAction } from "../palette/PaletteAction";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteList } from "../palette/PaletteList";
import { PaletteNote } from "../palette/PaletteNote";
import { PaletteRow } from "../palette/PaletteRow";
import { quietButton } from "../repo/repo-chrome";
import { PathCrumbs } from "./PathCrumbs";
import { optionId, type PaletteScope, primaryChord, primaryPressed } from "./palette-scope";
import { useFolderListing } from "./useFolderListing";

const up = "..";

function tailOf(input: string): string {
  return input.split(/[\\/]/).at(-1) ?? "";
}

export function FolderView({
  scope,
  purpose,
}: {
  readonly scope: PaletteScope;
  readonly purpose: FolderPurpose;
}) {
  const text = useText();
  const t = text.projects;
  const { places } = scope.places;
  const input = scope.level.input;
  const separator = places?.separator ?? "/";
  const home = places?.home ?? "/";
  const typed =
    places === null ? null : typedPath(input.trim() === "" ? "~/" : input, home, separator);
  const [active, setActive] = useState<number>(-1);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const read = useFolderListing(scope.projects, typed?.directory ?? null);
  const listing = read.listing;
  const partial = typed?.partial ?? "";
  const entries = listing?.kind === "listed" ? listing.entries : [];
  const ranked = rankFolders(entries, partial);
  const parent = typed === null ? null : parentOf(typed.directory, separator);
  const rows: readonly (FolderEntry | typeof up)[] = parent === null ? ranked : [up, ...ranked];
  const at = active >= rows.length ? -1 : active;
  const highlighted = at === -1 ? null : (rows[at] ?? null);
  const pick = highlighted === null || highlighted === up ? null : highlighted;
  const verdict = folderVerdict(purpose, read.current ? listing : null, partial, pick, separator);
  const show = (path: string): string => tildePath(path, home, separator);

  const retype = (next: string): void => {
    setActive(-1);
    setFailure(null);
    scope.dispatch({ kind: "type", input: next });
  };
  const enter = (row: FolderEntry | typeof up): void => {
    if (typed === null) return;
    const target = row === up ? parent : `${withSeparator(typed.directory, separator)}${row.name}`;
    if (target === null) return;
    retype(withSeparator(show(target), separator));
  };
  const base = input.slice(0, input.length - tailOf(input).length);

  const run = (): void => {
    const action = verdict.action;
    if (action === null || busy || scope.block !== null) return;
    if (action.kind === "open") {
      scope.done(action.projectId);
      return;
    }
    if (action.kind === "use") {
      scope.places.remember(action.path);
      scope.dispatch({ kind: "parent", parent: action.path });
      return;
    }
    const clone = scope.state.clone;
    const parentPath = parentOf(action.path, separator);
    setBusy(true);
    setFailure(null);
    const work =
      action.kind === "clone" || action.kind === "createClone"
        ? clone === null
          ? Promise.reject(new Error("no repository"))
          : scope.projects.clone(clone.source, action.path, clone.name).then((id) => {
              if (parentPath !== null) scope.places.remember(parentPath);
              scope.pending(id);
            })
        : scope.projects.add(action.path, action.kind === "createAdd").then((added) => {
            if (parentPath !== null) scope.places.remember(parentPath);
            scope.done(added.projectId);
          });
    work.then(
      () => {
        setBusy(false);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure({ error });
      },
    );
  };

  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (primaryPressed(event)) {
      event.preventDefault();
      run();
      return;
    }
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (rows.length === 0) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = at + step;
        setActive(next < -1 ? rows.length - 1 : next >= rows.length ? -1 : next);
        return;
      }
      case "Enter": {
        event.preventDefault();
        if (highlighted !== null) enter(highlighted);
        return;
      }
      case "Tab": {
        if (event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (highlighted !== null) {
          enter(highlighted);
          return;
        }
        const done = completeFolder(entries, partial);
        if (done.kind === "enter") retype(withSeparator(base + done.name, separator));
        if (done.kind === "extend") retype(base + done.text);
        return;
      }
      case "Backspace": {
        const field = event.currentTarget;
        const caret =
          field.selectionStart === field.selectionEnd && field.selectionEnd === input.length;
        if (!caret || !/[\\/]$/.test(input) || typed === null || parent === null) return;
        const kept = input.replace(/[\\/]+$/, "");
        const cut = Math.max(kept.lastIndexOf("/"), kept.lastIndexOf("\\"));
        if (cut < 0) return;
        event.preventDefault();
        retype(kept.slice(0, cut + 1));
        return;
      }
      default:
        return;
    }
  };

  const problem =
    failure !== null
      ? explain(text, scope.language, failure.error)
      : verdict.problem === null
        ? null
        : verdict.problem === "missing" && purpose === "location"
          ? t.missingLocation
          : t.problems[verdict.problem];
  const quiet =
    verdict.target !== null && !verdict.target.exists && verdict.target.creatable
      ? t.creates(
          verdict.target.creates.join(separator),
          show(verdict.target.base ?? verdict.target.path),
        )
      : scope.dropped
        ? t.dropBrowser
        : read.failure !== null
          ? explain(text, scope.language, read.failure)
          : null;
  const label =
    verdict.action === null
      ? purpose === "add"
        ? t.actions.add
        : purpose === "destination"
          ? t.actions.clone
          : t.actions.use
      : t.actions[verdict.action.kind];
  const reason =
    scope.block ?? (busy ? t.reading : verdict.action === null ? (problem ?? t.reading) : null);
  const chord = primaryChord(scope.os);
  const crumbs =
    typed === null ? [] : crumbsOf(verdict.target?.path ?? typed.directory, home, separator);
  const local = scope.folders !== null && purpose !== "destination";

  return (
    <PaletteFrame
      input={
        <div className="flex flex-col gap-1">
          <PaletteInput
            value={input}
            label={t.pathLabel}
            placeholder="~/"
            listId={scope.listId}
            active={
              highlighted === null
                ? null
                : optionId(scope.listId, highlighted === up ? up : highlighted.name)
            }
            inputRef={scope.inputRef}
            mono
            invalid={problem !== null}
            onChange={retype}
            onKeyDown={keys}
          />
          <PathCrumbs
            label={t.pathLabel}
            crumbs={crumbs}
            separator={separator}
            onSelect={(path) => {
              retype(withSeparator(show(path), separator));
              scope.inputRef.current?.focus();
            }}
          />
        </div>
      }
      note={
        problem !== null ? (
          <PaletteNote text={problem} tone="problem" />
        ) : (
          <PaletteNote text={quiet} tone="quiet" />
        )
      }
      body={
        <PaletteList id={scope.listId} label={t.pathLabel} stale={!read.current}>
          {rows.map((row, index) =>
            row === up ? (
              <PaletteRow
                key={up}
                id={optionId(scope.listId, up)}
                icon={CornerLeftUp}
                label=".."
                trailing={t.up}
                active={index === at}
                mono
                onPick={() => {
                  enter(up);
                }}
                onHover={() => {
                  setActive(index);
                }}
              />
            ) : (
              <PaletteRow
                key={row.name}
                id={optionId(scope.listId, row.name)}
                icon={Folder}
                label={row.name}
                mono
                trailing={
                  <>
                    {row.projectId === null ? null : <span>{t.isProject}</span>}
                    {row.git ? (
                      <GitBranch
                        role="img"
                        aria-label={t.isGit}
                        className="size-3 shrink-0 stroke-[1.8] text-muted-foreground/70"
                      />
                    ) : null}
                  </>
                }
                active={index === at}
                onPick={() => {
                  enter(row);
                }}
                onHover={() => {
                  setActive(index);
                }}
              />
            ),
          )}
          {listing?.kind === "listed" && ranked.length === 0 ? (
            <p className="px-2 py-1.5 text-ui-caption text-muted-foreground">
              {entries.length === 0 ? t.emptyFolder : t.noFolderMatch}
            </p>
          ) : null}
        </PaletteList>
      }
      footer={
        <PaletteFooter
          label={t.keys}
          legend={[
            { keys: "↑↓", label: t.legend.move },
            { keys: "↵", label: t.legend.enter },
            { keys: "tab", label: t.legend.complete },
            { keys: chord.label, label },
            { keys: "esc", label: t.legend.back },
          ]}
          extra={
            local ? (
              <button
                type="button"
                className={quietButton}
                onClick={() => {
                  scope.folders?.choose().then(
                    (path) => {
                      if (path !== null) retype(show(path));
                    },
                    () => undefined,
                  );
                }}
              >
                {t.chooseFolder}
              </button>
            ) : null
          }
          action={<PaletteAction label={label} reason={reason} shortcut={chord.aria} onRun={run} />}
        />
      }
    />
  );
}
