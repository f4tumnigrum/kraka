import {
  childOf,
  defaultParent,
  nameProblem,
  tildePath,
  withSeparator,
} from "@kraka/interface-core";
import { type KeyboardEvent, useId, useState } from "react";
import { Switch } from "../../components/ui/switch";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { PaletteAction } from "../palette/PaletteAction";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteNote } from "../palette/PaletteNote";
import { type PaletteScope, primaryChord, primaryPressed } from "./palette-scope";

export function CreateView({ scope }: { readonly scope: PaletteScope }) {
  const text = useText();
  const t = text.projects;
  const gitId = useId();
  const locationId = useId();
  const { places, recent } = scope.places;
  const name = scope.level.input;
  const separator = places?.separator ?? "/";
  const home = places?.home ?? "/";
  const parent = scope.state.parent ?? defaultParent(recent, places);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const problem = nameProblem(name);
  const shownParent = parent === null ? null : tildePath(parent, home, separator);
  const reason =
    scope.block ??
    (busy
      ? t.creation.stages.writing
      : problem !== null
        ? t.names[problem]
        : parent === null
          ? t.noParent
          : null);

  const create = (): void => {
    if (reason !== null || parent === null) return;
    setBusy(true);
    setFailure(null);
    scope.projects.create(parent, name, scope.state.git).then(
      (projectId) => {
        setBusy(false);
        scope.places.remember(parent);
        scope.done(projectId);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure({ error });
      },
    );
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || primaryPressed(event)) {
      event.preventDefault();
      create();
    }
  };
  const marker = "\u0000";
  const [before = "", after = ""] = t.createsAt(marker).split(marker);
  const rest =
    parent === null
      ? ""
      : childOf(parent, name === "" ? "…" : name, separator).slice(
          withSeparator(parent, separator).length,
        );
  const chord = primaryChord(scope.os);
  const shownProblem =
    failure !== null
      ? explain(text, scope.language, failure.error)
      : name !== "" && problem !== null
        ? t.names[problem]
        : null;

  return (
    <PaletteFrame
      input={
        <PaletteInput
          value={name}
          label={t.nameLabel}
          placeholder={t.nameLabel}
          listId={`${scope.listId}-none`}
          active={null}
          inputRef={scope.inputRef}
          invalid={shownProblem !== null}
          onChange={(value) => {
            setFailure(null);
            scope.dispatch({ kind: "type", input: value });
          }}
          onKeyDown={keys}
        />
      }
      note={<PaletteNote text={scope.block ?? shownProblem} tone="problem" />}
      body={
        <div className="flex h-[min(16.5rem,44dvh)] flex-col gap-px pb-1">
          <div className="flex min-h-7 min-w-0 items-center gap-3 px-2 text-ui-body">
            <span id={locationId} className="shrink-0 text-foreground">
              {t.location}
            </span>
            <button
              id={`${locationId}-path`}
              type="button"
              data-slot="create-location"
              aria-labelledby={`${locationId} ${locationId}-path`}
              title={parent ?? undefined}
              className="ml-auto min-w-0 truncate rounded-sm font-mono text-code text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
              onClick={() => {
                scope.dispatch({
                  kind: "open",
                  view: { kind: "folder", purpose: "location" },
                  input: "",
                  ...(parent === null ? {} : { location: parent }),
                });
              }}
            >
              {shownParent === null
                ? t.location
                : `${withSeparator(shownParent, separator)}${rest}`}
            </button>
          </div>
          <label
            htmlFor={gitId}
            className="flex min-h-7 min-w-0 cursor-pointer items-center gap-3 px-2 text-ui-body text-foreground"
          >
            <span className="min-w-0 flex-1 truncate">{t.gitInit}</span>
            <Switch
              id={gitId}
              size="sm"
              checked={scope.state.git}
              onCheckedChange={(git) => {
                scope.dispatch({ kind: "git", git });
              }}
            />
          </label>
        </div>
      }
      footer={
        <PaletteFooter
          label={t.keys}
          legend={[
            { keys: "↵", label: t.create },
            { keys: "esc", label: t.legend.back },
          ]}
          action={
            <PaletteAction label={t.create} reason={reason} shortcut={chord.aria} onRun={create} />
          }
        />
      }
    />
  );
}
