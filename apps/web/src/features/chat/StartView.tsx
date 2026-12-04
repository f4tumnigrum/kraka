import { useEffect, useState } from "react";
import { focusComposer } from "../projects/focus-composer";
import { PendingDrawer } from "../projects/PendingDrawer";
import { creationName } from "../projects/creation-label";
import { useProjectPalette } from "../projects/project-palette-context";
import { relationLine } from "../projects/relation-line";
import { flushSync } from "react-dom";
import {
  type Checkout,
  type ExecutorPick,
  type FolderSuggestion,
  blockingExecutor,
  menuExecutors,
  type InputDraft,
  type PermissionMode,
  type ProjectBranches,
  barrierOf,
  draftKeyOf,
  missingOf,
  startPick,
  startProjectOf,
  withinCeiling,
} from "@kraka/interface-core";
import { useReadable } from "../../hooks/use-readable";
import { cn } from "../../lib/utils";
import { replace, type Route } from "../../navigation/route";
import type { Machine, Platform, WorkAccess } from "../../platform/contract";
import type { MachineWorld } from "../machines/machine-world";
import { barrierText, explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { Composer } from "./composer/Composer";
import { ExecutorMenu } from "./composer/ExecutorMenu";
import { ModeControl } from "./composer/ModeControl";
import { ProjectMenu } from "./composer/ProjectMenu";
import { StartOptions } from "./composer/StartOptions";
import { recentStart, rememberStart } from "./composer/start-memory";
import type { SlashCommand } from "./composer/useCompletion";
import { useWarmHint } from "./composer/useWarmHint";
import { NoExecutorDrawer } from "../executors/NoExecutorDrawer";
import { useExecutorHelp } from "../executors/use-executor-help";
import { chooseFolder, draftFolder, dropFolder } from "../projects/draft-folder";
import { FirstFolders } from "../projects/FirstFolders";
import { useRecentFolders } from "../projects/use-recent-folders";

type StartHost = Pick<Platform, "language" | "copyText" | "openLink"> &
  WorkAccess<
    | "connection"
    | "catalog"
    | "executors"
    | "startThread"
    | "warm"
    | "projects"
    | "openScratch"
    | "projectBranches"
    | "listFiles"
    | "searchFiles"
  >;
const idle = { running: false, stopping: false } as const;

function arrive(route: Route): void {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still || typeof document.startViewTransition !== "function") {
    replace(route);
    return;
  }
  document.startViewTransition(() => {
    flushSync(() => {
      replace(route);
    });
  });
}

export function StartView({
  machine,
  world,
  project,
  platform,
}: {
  readonly machine: Machine;
  readonly world: MachineWorld;
  readonly project: string | null;
  readonly platform: StartHost;
}) {
  const text = useText();
  const connection = useReadable(platform.work.connection);
  const catalog = useReadable(platform.work.catalog);
  const { language } = useReadable(platform.language);
  const creations = useReadable(platform.work.projects.creations);
  const palette = useProjectPalette();
  const help = useExecutorHelp(platform);
  const chosenFolder = useReadable(draftFolder);
  const creation = creations.find((held) => held.id === project) ?? null;
  const folder =
    project === null && creation === null && chosenFolder?.machine === machine.id
      ? chosenFolder
      : null;
  const settledProject = creation?.state.kind === "done" ? creation.state.projectId : null;
  const [recent] = useState(() => {
    const held = recentStart();
    return held.machine === machine.id ? held : { ...held, projectId: null, executor: null };
  });
  const [picked, setPicked] = useState<ExecutorPick | null>(null);
  const [checkout, setCheckout] = useState<Checkout>("current");
  const [wanted, setWanted] = useState<PermissionMode | null>(null);
  const [chosenBase, setChosenBase] = useState<string | null>(null);
  const [repository, setRepository] = useState<{
    readonly projectId: string;
    readonly found: ProjectBranches;
  } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const listed = catalog.projects.some((known) => !known.scratch);
  const projectId =
    creation === null && folder === null
      ? startProjectOf(catalog, project, recent.projectId)
      : null;
  const suggestions = useRecentFolders(
    platform.work.projects,
    catalog.projects,
    !listed && creation === null,
  );
  const pickFolder = (suggestion: FolderSuggestion): void => {
    chooseFolder({ machine: machine.id, path: suggestion.path, name: suggestion.name });
  };
  const ready = menuExecutors(catalog).ready.length > 0;
  const blocking = ready ? null : blockingExecutor(catalog);
  const home = catalog.projects.find((known) => known.id === projectId);
  const named = home === undefined || home.scratch ? undefined : home;
  const versioned = home?.repository === true ? home.id : null;
  const branches =
    repository !== null && repository.projectId === versioned ? repository.found : null;
  const base = chosenBase ?? (branches?.head?.kind === "branch" ? branches.head.name : null);
  const pick = picked ?? startPick(catalog, recent.executor);
  const instance = catalog.executors.find((known) => known.id === pick?.instanceId);
  const ceiling = instance?.ceiling ?? "ask";
  const mode =
    wanted !== null && withinCeiling(wanted, ceiling) ? wanted : (instance?.mode ?? "ask");
  const missing = missingOf(catalog, pick);
  const warmDraft = useWarmHint(
    platform.work.warm,
    projectId === null || pick === null || missing !== null
      ? null
      : { projectId, executor: pick, mode },
  );
  const related =
    palette.added !== null &&
    palette.added.machine === machine.id &&
    palette.added.projectId === projectId
      ? relationLine(text, catalog, palette.added.relations)
      : null;
  const barrier = barrierOf(connection, "thread.send");
  const files =
    projectId === null
      ? null
      : {
          scope: projectId,
          list: (path: string) => platform.work.listFiles({ projectId, worktreeId: null }, path),
          search: (query: string) =>
            platform.work.searchFiles({ projectId, worktreeId: null }, query),
        };
  useEffect(() => {
    if (project !== null) dropFolder();
  }, [project]);
  useEffect(() => {
    if (settledProject === null) return;
    replace({ kind: "draft", machine: machine.id, project: settledProject });
    focusComposer();
  }, [settledProject, machine.id]);
  useEffect(() => {
    if (versioned === null) {
      return;
    }
    let live = true;
    platform.work.projectBranches(versioned).then(
      (found) => {
        if (live) {
          setRepository({ projectId: versioned, found });
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [platform.work, versioned]);

  const commands: readonly SlashCommand[] = [
    {
      name: "model",
      label: text.composer.switchModel,
      run: () => {
        setChoosing(true);
      },
    },
  ];
  const choose = (owner: string, next: string): void => {
    setFailure(null);
    replace({ kind: "draft", machine: owner, project: next });
  };
  const unfile = (): void => {
    const known = catalog.projects.find((held) => held.scratch);
    if (known !== undefined) {
      choose(machine.id, known.id);
      return;
    }
    setFailure(null);
    platform.work.openScratch().then(
      (next) => {
        choose(machine.id, next);
      },
      (error: unknown) => {
        setFailure({ error });
      },
    );
  };
  const slot = "";
  const [before = "", after = ""] = text.start.buildIn(slot).split(slot);
  const pickerClass =
    "ink-busy rounded-[0.2em] font-semibold outline-none transition-opacity duration-150 hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring/60 data-popup-open:opacity-70";
  const quietLink =
    "rounded-sm text-ui-body text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 data-popup-open:text-foreground";
  const reason =
    creation !== null
      ? text.projects.creation.wait
      : barrier !== null
        ? barrierText(text, barrier)
        : projectId === null && folder === null
          ? text.start.needProject
          : !ready && (missing === "executor" || missing === "unavailable")
            ? catalog.executors.length === 0
              ? text.executors.none
              : text.executors.noneReady
            : missing === "executor"
              ? text.start.needExecutor
              : missing === "model"
                ? text.start.needModel
                : missing === "unavailable"
                  ? instance === undefined
                    ? text.start.unavailable
                    : instance.enabled
                      ? text.start.signedOut
                      : text.start.disabled
                  : null;

  const start = async (input: InputDraft): Promise<void> => {
    if (pick === null || (projectId === null && folder === null)) {
      return;
    }
    const target =
      projectId ?? (await platform.work.projects.add(folder?.path ?? "", false)).projectId;
    if (folder !== null) dropFolder();
    const id = await platform.work.startThread({
      projectId: target,
      checkout: versioned === null ? "current" : checkout,
      base: versioned !== null && checkout === "new" ? base : null,
      executor: pick,
      mode,
      input,
    });
    rememberStart({ machine: machine.id, projectId: target, executor: pick });
    arrive({ kind: "conversation", machine: machine.id, id });
  };

  return (
    <div
      className="page-viewport flex flex-col items-center pt-8 pb-[calc(2rem+6vh)]"
      data-testid="start"
    >
      <div className="my-auto w-full max-w-(--chat-width) shrink-0 px-4" data-slot="start-anchor">
        <div
          className="flex w-full flex-col items-center pb-5 [@media(max-height:28rem)]:sr-only"
          data-slot="start-heading"
        >
          <h1
            className={cn(
              "text-center text-[calc(var(--type-heading-size)*1.4)] leading-[1.25] font-normal text-balance",
              named === undefined ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {creation !== null ? (
              creation.state.kind === "running" ? (
                text.projects.creation.settingUp(creationName(text, creation))
              ) : (
                creationName(text, creation)
              )
            ) : folder !== null ? (
              <>
                {before}
                <ProjectMenu
                  platform={platform}
                  world={world}
                  machine={machine}
                  language={language}
                  project={null}
                  folder={folder.path}
                  onFolder={pickFolder}
                  onProject={choose}
                  onScratch={unfile}
                  trigger={
                    <button
                      type="button"
                      aria-label={text.start.project}
                      title={folder.path}
                      className={pickerClass}
                    >
                      {folder.name}
                    </button>
                  }
                />
                {after}
              </>
            ) : named === undefined ? (
              text.start.workOn
            ) : (
              <>
                {before}
                <ProjectMenu
                  platform={platform}
                  world={world}
                  machine={machine}
                  language={language}
                  project={projectId}
                  folder={null}
                  onFolder={pickFolder}
                  onProject={choose}
                  onScratch={unfile}
                  trigger={
                    <button type="button" aria-label={text.start.project} className={pickerClass}>
                      {named.name}
                    </button>
                  }
                />
                {after}
              </>
            )}
          </h1>
          <p
            className="mt-2 flex min-h-6 flex-wrap items-center justify-center gap-x-3"
            data-slot="start-alternative"
          >
            {creation !== null || folder !== null ? null : failure !== null ? (
              <span role="alert" className="text-ui-body text-destructive">
                {explain(text, language, failure.error)}
              </span>
            ) : named !== undefined ? (
              barrier === null ? (
                <button type="button" className={quietLink} onClick={unfile}>
                  {text.start.withoutProject}
                </button>
              ) : null
            ) : listed ? (
              <ProjectMenu
                platform={platform}
                world={world}
                machine={machine}
                language={language}
                project={projectId}
                folder={null}
                onFolder={pickFolder}
                onProject={choose}
                onScratch={unfile}
                trigger={
                  <button type="button" aria-label={text.start.project} className={quietLink}>
                    {text.start.pickProject}
                  </button>
                }
              />
            ) : (
              <>
                <button
                  type="button"
                  data-slot="start-add-project"
                  disabled={palette.block !== null}
                  className={cn(quietLink, "font-medium text-foreground disabled:opacity-60")}
                  onClick={() => {
                    palette.open();
                  }}
                >
                  {text.projects.addProject}
                </button>
                {barrier === null ? (
                  <button type="button" className={quietLink} onClick={unfile}>
                    {text.start.withoutProject}
                  </button>
                ) : null}
                {palette.block === null ? null : (
                  <span className="basis-full text-center text-ui-caption text-muted-foreground">
                    {palette.block}
                  </span>
                )}
              </>
            )}
            {related === null ? null : (
              <span
                data-slot="start-relations"
                className="basis-full text-center text-ui-caption text-muted-foreground"
              >
                {related}
              </span>
            )}
          </p>
        </div>
        {listed || folder !== null || creation !== null || suggestions.length === 0 ? null : (
          <FirstFolders
            suggestions={suggestions}
            language={language}
            selected={null}
            onFolder={pickFolder}
            onMore={() => {
              palette.open();
            }}
          />
        )}
        <Composer
          key={creation?.id ?? projectId ?? folder?.path ?? "none"}
          platform={platform}
          draftKey={
            draftKeyOf({ kind: "draft", machine: machine.id, project: projectId ?? "" }) ?? "draft"
          }
          placeholder={text.composer.placeholderNew}
          activity={idle}
          blocked={reason}
          locked={null}
          autoFocus
          commands={commands}
          files={files}
          onSend={start}
          onDraft={warmDraft}
          top={
            creation === null || creation.state.kind === "done" ? (
              blocking === null || barrier !== null ? undefined : (
                <NoExecutorDrawer instance={blocking} help={help} />
              )
            ) : (
              <PendingDrawer
                creation={creation}
                projects={platform.work.projects}
                language={language}
                onRetried={(next) => {
                  replace({ kind: "draft", machine: machine.id, project: next });
                }}
                onDismissed={() => {
                  replace({ kind: "draft", machine: machine.id, project: null });
                }}
              />
            )
          }
          below={
            home?.repository === true ? (
              <StartOptions
                checkout={checkout}
                repository={branches}
                base={base}
                onCheckout={setCheckout}
                onBase={setChosenBase}
              />
            ) : undefined
          }
          tools={
            instance === undefined ? undefined : (
              <ModeControl mode={mode} ceiling={ceiling} language={language} onMode={setWanted} />
            )
          }
          controls={
            <ExecutorMenu
              open={choosing}
              onOpenChange={setChoosing}
              catalog={catalog}
              pick={pick}
              language={language}
              help={help}
              onPick={setPicked}
            />
          }
        />
      </div>
    </div>
  );
}
