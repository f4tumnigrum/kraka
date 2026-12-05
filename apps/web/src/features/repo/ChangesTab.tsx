import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  type ChangeScope,
  type ChangeSet,
  type Language,
  type RepoState,
  changeTotals,
  commitBarrier,
  headName,
} from "@kraka/interface-core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import type { ThreadSession } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { DiffStat } from "../chat/timeline/DiffView";
import { ChangeFile } from "./ChangeFile";
import { DiffBar } from "../chat/timeline/DiffBar";
import { PublishForm } from "./PublishForm";
import { headline, quietButton, well } from "./repo-chrome";

type Kind = ChangeScope["kind"];

type Loaded =
  | { readonly key: string; readonly kind: "ready"; readonly set: ChangeSet }
  | { readonly key: string; readonly kind: "failed"; readonly error: unknown };

export function ChangesTab({
  session,
  repo,
  lastRound,
  focus,
  language,
}: {
  readonly session: Pick<ThreadSession, "changes" | "publish">;
  readonly repo: RepoState;
  readonly lastRound: string | null;
  readonly focus: number;
  readonly language: Language;
}) {
  const text = useText();
  const [kind, setKind] = useState<Kind>("workingTree");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const kinds: readonly Kind[] = [
    "workingTree",
    ...(repo.base === null || headName(repo.status) === repo.base ? [] : (["branch"] as const)),
    ...(lastRound === null ? [] : (["round"] as const)),
  ];
  const shown = kinds.includes(kind) ? kind : "workingTree";
  const scope = useMemo((): ChangeScope => {
    if (shown === "branch" && repo.base !== null) {
      return { kind: "branch", base: repo.base };
    }
    return shown === "round" && lastRound !== null
      ? { kind: "round", roundId: lastRound }
      : { kind: "workingTree" };
  }, [shown, repo.base, lastRound]);
  const dirty = repo.status.kind === "ready" ? repo.status.dirty : null;
  const key = [
    scope.kind,
    scope.kind === "round" ? scope.roundId : scope.kind === "branch" ? scope.base : "",
    headName(repo.status) ?? "",
    dirty?.files ?? 0,
    dirty?.added ?? 0,
    dirty?.removed ?? 0,
  ].join(":");

  useEffect(() => {
    let live = true;
    session.changes(scope).then(
      (set) => {
        if (live) {
          setLoaded({ key, kind: "ready", set });
        }
      },
      (error: unknown) => {
        if (live) {
          setLoaded({ key, kind: "failed", error });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [session, scope, key]);

  const current = loaded !== null && loaded.key.split(":")[0] === scope.kind ? loaded : null;
  const files = current?.kind === "ready" ? current.set.files : [];
  const totals = changeTotals(files);
  const selectable = scope.kind === "workingTree" && commitBarrier(repo) === null;
  const paths = files.filter((file) => !excluded.has(file.path)).map((file) => file.path);
  const include = (path: string, on: boolean): void => {
    setExcluded((held) => {
      const next = new Set(held);
      if (on) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="changes-tab">
      <header className="flex shrink-0 flex-col gap-2 px-4 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={text.repo.chooseScope}
              disabled={kinds.length < 2}
              data-slot="changes-scope"
              className="group/scope flex min-w-0 items-start gap-1 rounded-md text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60 disabled:cursor-default"
            >
              <h2 className={cn(headline, "[overflow-wrap:anywhere]")}>
                {text.repo.headings[scope.kind]}
              </h2>
              {kinds.length < 2 ? null : (
                <ChevronDown
                  className="mt-1.5 size-3.5 shrink-0 stroke-[2] text-muted-foreground/70 transition-colors duration-100 group-hover/scope:text-foreground group-data-popup-open/scope:text-foreground"
                  aria-hidden
                />
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto max-w-80 min-w-56">
              <DropdownMenuRadioGroup
                value={shown}
                onValueChange={(value: string) => {
                  const next = kinds.find((known) => known === value);
                  if (next !== undefined) {
                    setKind(next);
                  }
                }}
              >
                {kinds.map((known) => (
                  <DropdownMenuRadioItem key={known} value={known} closeOnClick data-scope={known}>
                    <span className="min-w-0 flex-1">{text.repo.headings[known]}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {files.length === 0 ? null : (
            <span className="mt-1 shrink-0">
              <DiffStat added={totals.added} removed={totals.removed} />
            </span>
          )}
        </div>
        <p className="text-ui-caption text-muted-foreground" data-slot="changes-count">
          {current === null
            ? text.composer.loading
            : files.length === 0
              ? text.repo.none
              : selectable && paths.length !== files.length
                ? text.repo.selected(paths.length, files.length)
                : text.repo.files(files.length)}
        </p>
        {files.length === 0 ? null : (
          <DiffBar added={totals.added} removed={totals.removed} className="h-1" />
        )}
      </header>
      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain px-3">
        {current === null ? null : current.kind === "failed" ? (
          <p role="alert" className="px-1 py-2 text-ui-caption text-destructive">
            {explain(text, language, current.error)}
          </p>
        ) : files.length === 0 ? (
          scope.kind === "workingTree" && kinds.includes("branch") ? (
            <button
              type="button"
              data-slot="changes-empty"
              className={cn(quietButton, "-mt-1 text-foreground/80")}
              onClick={() => {
                setKind("branch");
              }}
            >
              {text.repo.seeBranch}
            </button>
          ) : null
        ) : (
          <ul className={cn(well, "m-0 flex list-none flex-col p-0.5")}>
            {files.map((file) => (
              <ChangeFile
                key={file.path}
                file={file}
                included={selectable ? !excluded.has(file.path) : null}
                onInclude={include}
              />
            ))}
          </ul>
        )}
        {current?.kind === "ready" && current.set.truncated ? (
          <p className="px-1 pt-2 text-ui-caption text-muted-foreground">{text.repo.truncated}</p>
        ) : null}
      </div>
      {scope.kind !== "workingTree" ? null : (
        <div className="shrink-0 p-3 empty:hidden" data-slot="publish">
          <PublishForm
            session={session}
            repo={repo}
            paths={paths}
            focus={focus}
            language={language}
          />
        </div>
      )}
    </div>
  );
}
