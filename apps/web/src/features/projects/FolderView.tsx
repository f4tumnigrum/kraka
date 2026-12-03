import {
  type FolderEntry,
  type FolderPurpose,
  childOf,
  completeFolder,
  crumbsOf,
  folderVerdict,
  locationShown,
  parentOf,
  pastedJump,
  pickerAim,
  pickerBackspace,
  pickerQuery,
  pickerTarget,
  primaryLabel,
  rankFolders,
  rebaseMissing,
  rememberedAfter,
  resolveLocation,
  tildePath,
  withSeparator,
} from "@kraka/interface-core";
import { GitBranch } from "lucide-react";
import { type KeyboardEvent, useEffect, useEffectEvent, useId, useState } from "react";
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
import { PickerPlaces } from "./PickerPlaces";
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
  const whereId = useId();
  const { places, recent } = scope.places;
  const input = scope.level.input;
  const separator = places?.separator ?? "/";
  const home = places?.home ?? "/";
  const location =
    places === null ? null : resolveLocation(scope.level.location, recent, home, separator);
  const query = location === null ? null : pickerQuery(location, input, home, separator);
  const filtering = query?.typing !== "path";
  const [active, setActive] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const read = useFolderListing(scope.projects, query?.directory ?? null, scope.online);
  const listing = read.listing;
  const partial = query?.partial ?? "";
  const entries = listing?.kind === "listed" ? listing.entries : [];
  const ranked = rankFolders(entries, partial);
  const parent = query === null ? null : parentOf(query.directory, separator);
  const rows: readonly (FolderEntry | typeof up)[] = parent === null ? ranked : [up, ...ranked];
  const automatic =
    filtering && partial !== "" && ranked.length > 0 ? rows.length - ranked.length : -1;
  const at = active === null ? automatic : active >= rows.length ? -1 : active;
  const highlighted = at === -1 ? null : (rows[at] ?? null);
  const pick = highlighted === null || highlighted === up ? null : highlighted;
  const aim =
    query === null
      ? { pick: null, partial: "" }
      : pickerAim(purpose, query, pick, scope.state.clone?.name ?? null);
  const verdict = folderVerdict(
    purpose,
    read.current ? listing : null,
    aim.partial,
    aim.pick,
    separator,
  );
  const show = (path: string): string => tildePath(path, home, separator);

  const rebased =
    filtering && read.current && listing !== null ? rebaseMissing(listing, input, separator) : null;
  const rebaseLocation = rebased?.location ?? null;
  const rebaseInput = rebased?.input ?? "";
  const settle = useEffectEvent((to: string, rest: string) => {
    scope.dispatch({ kind: "locate", location: to, input: rest });
  });
  useEffect(() => {
    if (rebaseLocation !== null) settle(rebaseLocation, rebaseInput);
  }, [rebaseLocation, rebaseInput]);

  const go = (path: string, rest = ""): void => {
    setActive(null);
    setFailure(null);
    scope.dispatch({ kind: "locate", location: path, input: rest });
  };
  const retype = (next: string): void => {
    setActive(null);
    setFailure(null);
    scope.dispatch({ kind: "type", input: next });
  };
  const change = (next: string): void => {
    const jump = pastedJump(input, next);
    if (jump === null) retype(next);
    else go(jump);
  };
  const enter = (row: FolderEntry | typeof up): void => {
    if (query === null) return;
    const target =
      row === up ? parent : childOf(read.listed ?? query.directory, row.name, separator);
    if (target !== null) go(target);
  };
  const base = input.slice(0, input.length - tailOf(input).length);

  const remember = (target: string): void => {
    for (const path of rememberedAfter(location, target, separator)) scope.places.remember(path);
  };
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
    setBusy(true);
    setFailure(null);
    const work =
      action.kind === "clone" || action.kind === "createClone"
        ? clone === null
          ? Promise.reject(new Error("no repository"))
          : scope.projects.clone(clone.source, action.path, clone.name).then((id) => {
              remember(action.path);
              scope.pending(id);
            })
        : scope.projects.add(action.path, action.kind === "createAdd").then((added) => {
            remember(action.path);
            scope.done(added.projectId, added.relations);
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
        else if (!filtering && verdict.target?.exists === true) go(verdict.target.path);
        return;
      }
      case "Tab": {
        if (event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (highlighted !== null && (!filtering || active !== null)) {
          enter(highlighted);
          return;
        }
        if (!read.current) return;
        const done = completeFolder(entries, partial);
        if (done.kind === "enter") {
          if (filtering && query !== null) go(childOf(query.directory, done.name, separator));
          else retype(withSeparator(base + done.name, separator));
        }
        if (done.kind === "extend") retype(filtering ? done.text : base + done.text);
        return;
      }
      case "Backspace": {
        const field = event.currentTarget;
        const caret =
          field.selectionStart === field.selectionEnd && field.selectionEnd === input.length;
        if (!caret || query === null) return;
        const back = pickerBackspace(input, parent !== null);
        if (back === null) return;
        event.preventDefault();
        if (back.kind === "retype") retype(back.input);
        else if (parent !== null) go(parent);
        return;
      }
      default:
        return;
    }
  };

  const problem =
    failure !== null
      ? explain(text, scope.language, failure.error)
      : scope.block !== null
        ? scope.block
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
          : places === null && scope.places.failure !== null
            ? explain(text, scope.language, scope.places.failure)
            : null;
  const label = t.primary(
    primaryLabel(
      purpose,
      verdict.action,
      verdict.target?.path ?? query?.directory ?? home,
      separator,
    ),
  );
  const reason =
    scope.block ?? (busy ? t.reading : verdict.action === null ? (problem ?? t.reading) : null);
  const chord = primaryChord(scope.os);
  const crumbs =
    location === null || !locationShown(input) ? [] : crumbsOf(location, home, separator);
  const chooser = scope.folders !== null && purpose !== "destination" ? scope.folders : null;
  const target = query === null ? "here" : pickerTarget(query, pick);
  const aimed = verdict.target?.path ?? query?.directory ?? null;

  return (
    <PaletteFrame
      input={
        <div className="flex min-w-0 items-center px-2">
          {crumbs.length === 0 ? null : (
            <>
              <PathCrumbs
                label={t.pathLabel}
                crumbs={crumbs}
                separator={separator}
                onSelect={(path) => {
                  go(path);
                }}
              />
              {crumbs.at(-1)?.label === separator ? null : (
                <span
                  aria-hidden
                  className="shrink-0 px-1 font-mono text-[length:calc(var(--type-code-size)*1.1)] text-muted-foreground/45"
                >
                  {separator}
                </span>
              )}
            </>
          )}
          {query === null ? null : (
            <span id={whereId} hidden>
              {t.inFolder(show(query.directory))}
            </span>
          )}
          <PaletteInput
            value={input}
            label={t.filterPlaceholder}
            {...(query === null ? {} : { describedBy: whereId })}
            placeholder={t.filterPlaceholder}
            listId={scope.listId}
            active={
              highlighted === null
                ? null
                : optionId(scope.listId, highlighted === up ? up : highlighted.name)
            }
            inputRef={scope.inputRef}
            inline
            mono
            invalid={problem !== null}
            onChange={change}
            onKeyDown={keys}
          />
        </div>
      }
      note={
        problem !== null ? (
          <PaletteNote text={problem} tone="problem" />
        ) : quiet !== null && quiet !== "" ? (
          <PaletteNote text={quiet} tone="quiet" />
        ) : (
          <PickerPlaces
            label={t.placesLabel}
            places={places}
            current={query?.directory ?? null}
            onSelect={(path) => {
              go(path);
            }}
          />
        )
      }
      body={
        <PaletteList id={scope.listId} label={t.pathLabel} stale={!read.current}>
          {rows.map((row, index) =>
            row === up ? (
              <PaletteRow
                key={up}
                id={optionId(scope.listId, up)}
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
            { keys: "↵", label: t.legend.enter },
            { keys: "⌫", label: t.legend.up },
            { keys: "tab", label: t.legend.complete },
          ]}
          extra={
            chooser === null ? null : (
              <button
                type="button"
                className={quietButton}
                onClick={() => {
                  chooser.choose(query?.directory ?? null).then(
                    (path) => {
                      if (path !== null) go(path);
                      else scope.inputRef.current?.focus();
                    },
                    () => undefined,
                  );
                }}
              >
                {t.chooseFolder}
              </button>
            )
          }
          action={
            <PaletteAction
              label={label}
              reason={reason}
              shortcut={chord.aria}
              hint={chord.label}
              {...(aimed === null
                ? {}
                : { target: `${t.legend.target[target]} · ${t.target(show(aimed))}` })}
              onRun={run}
            />
          }
        />
      }
    />
  );
}
