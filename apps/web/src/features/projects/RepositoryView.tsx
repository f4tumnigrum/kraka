import {
  type RepositoryList,
  type RepositoryLookup,
  type RepositorySummary,
  cloneDestination,
  defaultParent,
  repositoryReference,
  tildePath,
} from "@kraka/interface-core";
import { BookMarked, GitFork } from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { PaletteAction } from "../palette/PaletteAction";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteGroup } from "../palette/PaletteGroup";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteList } from "../palette/PaletteList";
import { PaletteNote } from "../palette/PaletteNote";
import { PaletteRow } from "../palette/PaletteRow";
import { optionId, type PaletteScope, primaryChord, primaryPressed } from "./palette-scope";

const lookupMs = 320;
const listMs = 220;

interface Looked {
  readonly text: string;
  readonly result: RepositoryLookup | null;
  readonly failure: unknown;
}

export function RepositoryView({ scope }: { readonly scope: PaletteScope }) {
  const text = useText();
  const t = text.projects;
  const input = scope.level.input;
  const reference = repositoryReference(input);
  const [looked, setLooked] = useState<Looked | null>(null);
  const [mine, setMine] = useState<RepositoryList | null>(null);
  const [active, setActive] = useState(-1);
  const parses = reference !== null;
  const looks = reference !== null && reference.host !== "";
  const filter = parses ? "" : input.trim();

  useEffect(() => {
    if (!looks) return;
    let live = true;
    const wanted = input.trim();
    const timer = setTimeout(() => {
      scope.projects.lookup(wanted).then(
        (result) => {
          if (live) setLooked({ text: wanted, result, failure: null });
        },
        (failure: unknown) => {
          if (live) setLooked({ text: wanted, result: null, failure });
        },
      );
    }, lookupMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scope.projects, input, looks]);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      scope.projects.repositories(filter).then(
        (list) => {
          if (live) setMine(list);
        },
        () => {
          if (live) setMine({ kind: "unavailable", problem: "other" });
        },
      );
    }, listMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scope.projects, filter]);

  const current = looked !== null && looked.text === input.trim() ? looked : null;
  const found = current?.result?.kind === "found" ? current.result.repository : null;
  const listed = mine?.kind === "listed" ? mine.repositories : [];
  const same = (held: RepositorySummary): boolean =>
    found !== null && held.owner === found.owner && held.name === found.name;
  const yours = listed.filter((held) => !same(held));
  const rows: readonly RepositorySummary[] = found === null ? yours : [found, ...yours];
  const keyOf = (index: number): string => {
    const held = rows[index];
    return held === undefined
      ? ""
      : `${index === 0 && found !== null ? "found" : "mine"}-${held.owner}-${held.name}`;
  };
  const at = active >= rows.length ? -1 : active;

  const proceed = (source: string, name: string): void => {
    const { places, recent } = scope.places;
    const parent = defaultParent(recent, places);
    const separator = places?.separator ?? "/";
    const home = places?.home ?? "/";
    const destination =
      parent === null
        ? `~/${name}`
        : tildePath(cloneDestination(parent, name, separator), home, separator);
    scope.dispatch({ kind: "clone", clone: { source, name }, destination });
  };
  const blocked =
    reference === null
      ? t.repoUnparsed
      : current === null && looks
        ? t.looking
        : current?.result?.kind === "unavailable" && current.result.problem === "notVisible"
          ? t.forge.notVisible
          : null;
  const next = (): void => {
    if (scope.block !== null) return;
    const chosen = at === -1 ? null : rows[at];
    if (chosen !== undefined && chosen !== null) {
      proceed(chosen === found ? input.trim() : `${chosen.owner}/${chosen.name}`, chosen.name);
      return;
    }
    if (reference !== null && blocked === null) proceed(input.trim(), reference.name);
  };

  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (primaryPressed(event) || event.key === "Enter") {
      event.preventDefault();
      next();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const moved = at + step;
      setActive(moved < -1 ? rows.length - 1 : moved >= rows.length ? -1 : moved);
    }
  };

  const problem =
    current?.failure !== null && current?.failure !== undefined
      ? explain(text, scope.language, current.failure)
      : reference !== null && current?.result?.kind === "unavailable"
        ? t.forge[current.result.problem]
        : null;
  const facts = (repository: RepositorySummary): string =>
    [
      t.visibility[repository.visibility],
      repository.defaultBranch === null ? null : t.defaultBranch(repository.defaultBranch),
    ]
      .filter((part) => part !== null)
      .join(" · ");
  const chord = primaryChord(scope.os);
  const reason = scope.block ?? (at === -1 ? blocked : null);
  const row = (repository: RepositorySummary, index: number, summary: boolean) => (
    <PaletteRow
      key={keyOf(index)}
      id={optionId(scope.listId, keyOf(index))}
      icon={summary ? GitFork : BookMarked}
      label={`${repository.owner}/${repository.name}`}
      {...(repository.description === null || repository.description === ""
        ? {}
        : { detail: repository.description })}
      trailing={facts(repository)}
      active={index === at}
      onPick={() => {
        proceed(summary ? input.trim() : `${repository.owner}/${repository.name}`, repository.name);
      }}
      onHover={() => {
        setActive(index);
      }}
    />
  );

  return (
    <PaletteFrame
      input={
        <PaletteInput
          value={input}
          label={t.repoLabel}
          placeholder={t.repoPlaceholder}
          listId={scope.listId}
          active={at === -1 ? null : optionId(scope.listId, keyOf(at))}
          inputRef={scope.inputRef}
          mono
          invalid={problem !== null && blocked !== null}
          onChange={(value) => {
            setActive(-1);
            scope.dispatch({ kind: "type", input: value });
          }}
          onKeyDown={keys}
        />
      }
      note={
        problem !== null ? (
          <PaletteNote text={problem} tone={blocked === null ? "quiet" : "problem"} />
        ) : (
          <PaletteNote text={looks && current === null ? t.looking : null} tone="quiet" />
        )
      }
      body={
        <PaletteList id={scope.listId} label={t.repoLabel} stale={looks && current === null}>
          {found === null ? null : row(found, 0, true)}
          {yours.length === 0 ? null : (
            <PaletteGroup id={`${scope.listId}-yours`} label={t.yours}>
              {yours.map((repository, index) =>
                row(repository, index + (found === null ? 0 : 1), false),
              )}
            </PaletteGroup>
          )}
          {mine?.kind === "unavailable" && found === null ? (
            <p className="px-2 py-1.5 text-ui-caption text-muted-foreground">
              {t.forge[mine.problem]}
            </p>
          ) : null}
        </PaletteList>
      }
      footer={
        <PaletteFooter
          label={t.keys}
          legend={[
            { keys: "↑↓", label: t.legend.move },
            { keys: "↵", label: t.next },
            { keys: "esc", label: t.legend.back },
          ]}
          action={
            <PaletteAction label={t.next} reason={reason} shortcut={chord.aria} onRun={next} />
          }
        />
      }
    />
  );
}
