import {
  type FolderSuggestion,
  type Language,
  type Os,
  type PaletteLevel,
  type PaletteState,
  type ProjectRelation,
  paletteStart,
  paletteStep,
  topOf,
} from "@kraka/interface-core";
import { X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { FolderPicker, ProjectsClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { Palette } from "../palette/Palette";
import { type PaletteCrumb, PaletteCrumbs } from "../palette/PaletteCrumbs";
import { CreateView } from "./CreateView";
import { FolderView } from "./FolderView";
import type { PaletteOpening } from "./project-palette-context";
import type { PaletteScope } from "./palette-scope";
import { RepositoryView } from "./RepositoryView";
import { SourcesView } from "./SourcesView";
import { useDirectAdd } from "./useDirectAdd";
import { usePalettePlaces } from "./usePalettePlaces";

export function ProjectPalette({
  opening,
  machine,
  chooser,
  projects,
  environment,
  os,
  language,
  folders,
  suggestions,
  block,
  online,
  onClose,
  onDone,
  onPending,
}: {
  readonly opening: PaletteOpening;
  readonly machine: string;
  readonly chooser: { readonly label: string; readonly onSelect: () => void } | null;
  readonly projects: ProjectsClient;
  readonly environment: string;
  readonly os: Os;
  readonly language: Language;
  readonly folders: FolderPicker | null;
  readonly suggestions: readonly FolderSuggestion[];
  readonly block: string | null;
  readonly online: boolean;
  readonly onClose: (returnFocus: boolean) => void;
  readonly onDone: (projectId: string, relations: readonly ProjectRelation[]) => void;
  readonly onPending: (creationId: string) => void;
}) {
  const text = useText();
  const t = text.projects;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<PaletteState>(() =>
    paletteStart(opening.view, opening.input ?? ""),
  );
  const [open, setOpen] = useState(true);
  const [returnFocus, setReturnFocus] = useState(true);
  const places = usePalettePlaces(projects, environment, online);
  const level = topOf(state);

  const close = (back: boolean): void => {
    setReturnFocus(back);
    setOpen(false);
    onClose(back);
  };
  const done = (projectId: string, relations: readonly ProjectRelation[] = []): void => {
    close(false);
    onDone(projectId, relations);
  };
  const direct = useDirectAdd({ projects, folders, places, inputRef, onDone: done });
  const addDropped = useEffectEvent((path: string) => {
    direct?.add(path);
  });
  const droppedPath = opening.add;
  useEffect(() => {
    if (droppedPath !== undefined) addDropped(droppedPath);
  }, [droppedPath]);
  const dispatch: PaletteScope["dispatch"] = (action) => {
    const next = paletteStep(state, action);
    if (next === null) {
      close(true);
      return;
    }
    setState(next);
    if (action.kind !== "type") queueMicrotask(() => inputRef.current?.focus());
  };
  const scope: PaletteScope = {
    machine,
    projects,
    places,
    state,
    level,
    inputRef,
    listId,
    os,
    language,
    folders,
    suggestions,
    direct,
    block,
    online,
    dropped: opening.dropped === true && state.stack.length <= 2,
    dispatch,
    done,
    leave: () => {
      close(false);
    },
    pending: (creationId) => {
      close(false);
      onPending(creationId);
    },
  };
  const labelOf = (held: PaletteLevel): string => {
    switch (held.view.kind) {
      case "sources":
        return t.title;
      case "repository":
        return t.repoLabel;
      case "create":
        return t.source.create;
      case "folder":
        return held.view.purpose === "add"
          ? t.source.local
          : held.view.purpose === "destination"
            ? t.destination
            : t.location;
    }
  };
  const crumbs: PaletteCrumb[] = [
    ...(chooser === null ? [] : [{ key: "machine", ...chooser }]),
    ...state.stack.map((held, depth) => ({
      key: `${String(depth)}:${held.view.kind}`,
      label: labelOf(held),
      onSelect: () => {
        dispatch({ kind: "jump", depth });
      },
    })),
  ];
  const view = level.view;

  return (
    <Palette
      open={open}
      label={t.title}
      focus={inputRef}
      returnFocus={returnFocus}
      onBack={() => {
        dispatch({ kind: "back" });
      }}
      onClose={() => {
        close(true);
      }}
      header={
        <>
          <PaletteCrumbs label={t.crumbs} crumbs={crumbs} />
          <button
            type="button"
            aria-label={t.close}
            className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
            onClick={() => {
              close(true);
            }}
          >
            <X aria-hidden className="size-3.5 stroke-[1.8]" />
          </button>
        </>
      }
    >
      {view.kind === "sources" ? (
        <SourcesView key={state.stack.length} scope={scope} />
      ) : view.kind === "folder" ? (
        <FolderView
          key={`${String(state.stack.length)}:${view.purpose}`}
          scope={scope}
          purpose={view.purpose}
        />
      ) : view.kind === "repository" ? (
        <RepositoryView key={state.stack.length} scope={scope} />
      ) : (
        <CreateView key={state.stack.length} scope={scope} />
      )}
    </Palette>
  );
}
