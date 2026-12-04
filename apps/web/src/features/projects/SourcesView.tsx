import {
  type ForgeAccount,
  type HostPlace,
  classifyInput,
  suggestionMatches,
  tildePath,
} from "@kraka/interface-core";
import {
  Folder,
  FolderPlus,
  GitFork,
  HardDrive,
  History,
  Link2,
  type LucideIcon,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { explain, timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { chooseFolder } from "./draft-folder";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteGroup } from "../palette/PaletteGroup";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteList } from "../palette/PaletteList";
import { PaletteNote } from "../palette/PaletteNote";
import { PaletteRow } from "../palette/PaletteRow";
import { optionId, type PaletteScope } from "./palette-scope";

interface Choice {
  readonly key: string;
  readonly group: "recent" | "sources";
  readonly icon: LucideIcon;
  readonly label: string;
  readonly detail?: string;
  readonly trailing?: string;
  readonly mono?: boolean;
  readonly reason: string | null;
  readonly pick: () => void;
}

function wanted(choice: Choice, filter: string): boolean {
  if (filter === "") return true;
  const needle = filter.toLocaleLowerCase();
  return [choice.label, choice.detail ?? ""].some((part) =>
    part.toLocaleLowerCase().includes(needle),
  );
}

export function SourcesView({ scope }: { readonly scope: PaletteScope }) {
  const text = useText();
  const t = text.projects;
  const { places, recent } = scope.places;
  const [forge, setForge] = useState<ForgeAccount | null>(null);
  const [active, setActive] = useState(0);
  const typed = classifyInput(scope.level.input);
  const filter = typed.kind === "filter" ? typed.text : "";

  const online = scope.online;
  useEffect(() => {
    if (!online) return;
    let live = true;
    scope.projects.forge().then(
      (account) => {
        if (live) setForge(account);
      },
      () => {
        if (live) setForge({ kind: "unavailable", problem: "other" });
      },
    );
    return () => {
      live = false;
    };
  }, [scope.projects, online]);

  const browse = (path: string): void => {
    scope.dispatch({
      kind: "open",
      view: { kind: "folder", purpose: "add" },
      input: "",
      location: path,
    });
  };
  const direct = scope.direct;
  const directState = direct?.state ?? { kind: "idle" };
  const directBusy = directState.kind === "choosing" || directState.kind === "adding";
  const placeOf = (path: string, kind: HostPlace["kind"] | "recent"): Choice => ({
    key: `place:${path}`,
    group: "recent",
    icon: kind === "recent" ? History : kind === "root" ? HardDrive : Folder,
    label: places === null ? path : tildePath(path, places.home, places.separator),
    ...(kind === "recent" ? {} : { trailing: t.places[kind] }),
    mono: true,
    reason: null,
    pick: () => {
      browse(path);
    },
  });
  const seen = new Set<string>();
  const recentRows: Choice[] = [];
  const [now] = useState(Date.now);
  for (const suggestion of scope.suggestions.slice(0, 5)) {
    if (filter !== "" && !suggestionMatches(suggestion, filter)) continue;
    seen.add(suggestion.path);
    recentRows.push({
      key: `recent:${suggestion.path}`,
      group: "recent",
      icon: History,
      label: suggestion.name,
      detail: suggestion.place,
      trailing: timeLabel(text, scope.language, now, suggestion.usedAt),
      reason: null,
      pick: () => {
        scope.leave();
        chooseFolder({ machine: scope.machine, path: suggestion.path, name: suggestion.name });
      },
    });
  }
  for (const path of recent) {
    if (seen.has(path)) continue;
    seen.add(path);
    recentRows.push(placeOf(path, "recent"));
  }
  for (const place of places?.places ?? []) {
    if (place.kind === "root" || seen.has(place.path) || recentRows.length >= 5) continue;
    seen.add(place.path);
    recentRows.push(placeOf(place.path, place.kind));
  }
  const forgeReason =
    forge === null ? null : forge.kind === "unavailable" ? t.forge[forge.problem] : null;
  const sources: Choice[] = [
    {
      key: "local",
      group: "sources",
      icon: Folder,
      label: t.source.local,
      detail: t.source.localHint,
      reason: directBusy ? t.choosing : null,
      pick: () => {
        if (direct !== null) direct.choose();
        else scope.dispatch({ kind: "open", view: { kind: "folder", purpose: "add" }, input: "" });
      },
    },
    {
      key: "url",
      group: "sources",
      icon: Link2,
      label: t.source.url,
      detail: t.source.urlHint,
      reason: null,
      pick: () => {
        scope.dispatch({ kind: "open", view: { kind: "repository" }, input: "" });
      },
    },
    {
      key: "github",
      group: "sources",
      icon: GitFork,
      label: t.source.github,
      ...(forgeReason === null ? { detail: t.source.githubHint } : { trailing: forgeReason }),
      reason: forgeReason,
      pick: () => {
        scope.dispatch({ kind: "open", view: { kind: "repository" }, input: "" });
      },
    },
    {
      key: "new",
      group: "sources",
      icon: FolderPlus,
      label: t.source.create,
      detail: t.source.createHint,
      reason: null,
      pick: () => {
        scope.dispatch({ kind: "open", view: { kind: "create" }, input: "" });
      },
    },
  ];
  const shown = [...recentRows, ...sources].filter((choice) => wanted(choice, filter));
  const at = Math.min(active, Math.max(0, shown.length - 1));
  const current = shown[at];

  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (shown.length === 0) return;
      setActive((at + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (current !== undefined && current.reason === null) current.pick();
    }
  };

  const rows = (group: Choice["group"]) =>
    shown
      .filter((choice) => choice.group === group)
      .map((choice) => (
        <PaletteRow
          key={choice.key}
          id={optionId(scope.listId, choice.key)}
          icon={choice.icon}
          label={choice.label}
          {...(choice.detail === undefined ? {} : { detail: choice.detail })}
          {...(choice.trailing === undefined ? {} : { trailing: choice.trailing })}
          mono={choice.mono ?? false}
          active={choice === current}
          disabled={choice.reason !== null}
          onPick={choice.pick}
          onHover={() => {
            setActive(shown.indexOf(choice));
          }}
        />
      ));
  const recentShown = rows("recent");
  const sourcesShown = rows("sources");

  return (
    <PaletteFrame
      input={
        <PaletteInput
          value={scope.level.input}
          label={t.title}
          placeholder={t.sourcesPlaceholder}
          listId={scope.listId}
          active={current === undefined ? null : optionId(scope.listId, current.key)}
          inputRef={scope.inputRef}
          onChange={(input) => {
            setActive(0);
            scope.dispatch({ kind: "type", input });
          }}
          onKeyDown={keys}
        />
      }
      note={
        scope.block !== null ? (
          <PaletteNote text={scope.block} tone="problem" />
        ) : directState.kind === "failed" ? (
          <PaletteNote text={explain(text, scope.language, directState.error)} tone="problem" />
        ) : (
          <PaletteNote
            text={
              directState.kind === "choosing"
                ? t.choosing
                : directState.kind === "adding"
                  ? t.adding(directState.name)
                  : null
            }
            tone="quiet"
          />
        )
      }
      body={
        <PaletteList id={scope.listId} label={t.title} stale={false}>
          {recentShown.length === 0 ? null : (
            <PaletteGroup id={`${scope.listId}-recent`} label={t.recent}>
              {recentShown}
            </PaletteGroup>
          )}
          {sourcesShown.length === 0 ? null : (
            <PaletteGroup id={`${scope.listId}-sources`} label={t.sources}>
              {sourcesShown}
            </PaletteGroup>
          )}
          {shown.length === 0 ? (
            <p className="px-2 py-1.5 text-ui-caption text-muted-foreground">{t.noMatch}</p>
          ) : null}
        </PaletteList>
      }
      footer={
        <PaletteFooter
          label={t.keys}
          legend={[
            { keys: "↑↓", label: t.legend.move },
            { keys: "↵", label: t.legend.select },
            { keys: "esc", label: t.legend.back },
          ]}
          action={null}
        />
      }
    />
  );
}
