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
      note={<PaletteNote text={shownProblem} tone="problem" />}
      body={
        <div className="flex min-h-[7.5rem] flex-col gap-2 px-1.5 pt-0.5 pb-2">
          <p className="flex min-w-0 items-baseline text-ui-caption text-muted-foreground">
            <span className="shrink-0 whitespace-pre">{before}</span>
            <button
              type="button"
              title={parent ?? undefined}
              className="min-w-0 shrink truncate rounded-sm font-mono text-code text-foreground/85 underline decoration-foreground/25 underline-offset-2 outline-none transition-colors duration-100 hover:decoration-foreground/60 focus-visible:ring-1 focus-visible:ring-ring/60"
              onClick={() => {
                scope.dispatch({
                  kind: "open",
                  view: { kind: "folder", purpose: "location" },
                  input: shownParent === null ? "~/" : withSeparator(shownParent, separator),
                });
              }}
            >
              {shownParent === null ? t.location : withSeparator(shownParent, separator)}
            </button>
            <span className="shrink-0 font-mono text-code text-foreground/85">{rest}</span>
            <span className="shrink-0 whitespace-pre">{after}</span>
          </p>
          <label
            htmlFor={gitId}
            className="flex w-fit cursor-pointer items-center gap-2 text-ui-caption text-foreground/85"
          >
            <Switch
              id={gitId}
              size="sm"
              checked={scope.state.git}
              onCheckedChange={(git) => {
                scope.dispatch({ kind: "git", git });
              }}
            />
            {t.gitInit}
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
