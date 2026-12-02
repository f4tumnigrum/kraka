import { useState } from "react";
import { flushSync } from "react-dom";
import { replace, type Route } from "../../navigation/route";
import { useReadable } from "../../hooks/use-readable";
import { cn } from "../../lib/utils";
import type { EnvironmentAccess, Platform } from "../../platform/contract";
import {
  type ExecutorChoice,
  type InputPart,
  type PolicyPreset,
  type StartPlace,
  completeChoice,
  draftKeyOf,
  gate,
  missingOf,
  placesOf,
  presetBinding,
  projectName,
  resolveStartProject,
  scratchGroup,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { Composer } from "./composer/Composer";
import { writeDraft } from "./composer/drafts";
import { BindingMenu } from "./composer/BindingMenu";
import type { SlashCommand } from "./composer/useCompletion";
import { ProjectMenu } from "./composer/ProjectMenu";
import { StartOptions } from "./composer/StartOptions";
import { PolicyButton } from "./composer/TurnTools";

type StartHost = Pick<Platform, "language"> &
  EnvironmentAccess<
    "state" | "listFiles" | "searchFiles" | "createConversation" | "submitTurn" | "addWorkspace"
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
  project,
  platform,
}: {
  readonly project: string | null;
  readonly platform: StartHost;
}) {
  const text = useText();
  const environment = useReadable(platform.environment.state);
  const { language } = useReadable(platform.language);
  const chosen = resolveStartProject(environment, project);
  const owner = chosen === scratchGroup ? null : chosen;
  const [picked, setPicked] = useState<ExecutorChoice | null>(null);
  const [place, setPlace] = useState<StartPlace>({ kind: "primary" });
  const [preset, setPreset] = useState<PolicyPreset>("workspace_auto");
  const [effort, setEffort] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const binding = picked ?? presetBinding(environment, owner);
  const missing = missingOf(environment, binding);
  const offline = gate(environment, "restricted");
  const named = environment.projects.find(
    (known) => known.project_id === owner && known.scratch !== true,
  );
  const name =
    named === undefined
      ? null
      : projectName(
          named,
          new Map(environment.workspaces.map((workspace) => [workspace.workspace_id, workspace])),
        );
  const hasProjects = environment.projects.some((known) => known.scratch !== true);
  const home = environment.projects.find((known) => known.project_id === owner);
  const workspace =
    home === undefined
      ? null
      : place.kind === "workspace"
        ? place.workspace_id
        : home.primary_workspace_id;
  const files =
    workspace === null
      ? null
      : {
          scope: workspace,
          list: (path: string) => platform.environment.listFiles(workspace, path),
          search: (query: string) => platform.environment.searchFiles(workspace, query),
        };
  const commands: readonly SlashCommand[] = [
    {
      name: "model",
      label: text.composer.switchModel,
      run: () => {
        setChoosing(true);
      },
    },
  ];
  const choose = (next: string): void => {
    replace({ kind: "draft", project: next });
  };
  const slot = "\uE000";
  const [before = "", after = ""] = text.start.buildIn(slot).split(slot);
  const pickerClass =
    "ink-busy rounded-[0.2em] font-semibold outline-none transition-opacity duration-150 hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring/60 data-popup-open:opacity-70";
  const quietLink =
    "rounded-sm text-ui-body text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 data-popup-open:text-foreground";
  const reason =
    offline !== null
      ? text.list.reasons[offline]
      : missing === "executor"
        ? text.start.needExecutor
        : missing === "model"
          ? text.start.executorWhy("no_credential")
          : missing === "unavailable"
            ? text.start.executorWhy(null)
            : null;

  const start = async (input: readonly InputPart[], typed: string): Promise<void> => {
    const client = platform.environment;
    if (binding === null) {
      return;
    }
    const id = await client.createConversation({ project: owner, place, binding });
    try {
      await client.submitTurn(id, input);
    } catch (error: unknown) {
      writeDraft(draftKeyOf({ kind: "conversation", id }) ?? id, typed);
      replace({ kind: "conversation", id });
      throw error;
    }
    arrive({ kind: "conversation", id });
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
              name === null ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {name === null ? (
              text.start.workOn
            ) : (
              <>
                {before}
                <ProjectMenu
                  platform={platform}
                  environment={environment}
                  project={chosen}
                  onProject={choose}
                  trigger={
                    <button type="button" aria-label={text.start.project} className={pickerClass}>
                      {name}
                    </button>
                  }
                />
                {after}
              </>
            )}
          </h1>
          <p className="mt-2 flex h-6 items-center justify-center" data-slot="start-alternative">
            {name !== null ? (
              <button
                type="button"
                className={quietLink}
                onClick={() => {
                  choose(scratchGroup);
                }}
              >
                {text.start.withoutProject}
              </button>
            ) : (
              <ProjectMenu
                platform={platform}
                environment={environment}
                project={chosen}
                onProject={choose}
                trigger={
                  <button type="button" aria-label={text.start.project} className={quietLink}>
                    {hasProjects ? text.start.pickProject : text.list.addProject}
                  </button>
                }
              />
            )}
          </p>
        </div>
        <Composer
          key={chosen}
          platform={platform}
          draftKey={draftKeyOf({ kind: "draft", project: chosen }) ?? "draft"}
          placeholder={text.composer.placeholderNew}
          activity={idle}
          blocked={reason}
          locked={null}
          autoFocus
          commands={commands}
          files={files}
          onSend={start}
          below={
            placesOf(environment, owner).length === 0 ? undefined : (
              <StartOptions
                environment={environment}
                project={chosen}
                place={place}
                onPlace={setPlace}
              />
            )
          }
          tools={<PolicyButton preset={preset} language={language} onPreset={setPreset} />}
          controls={
            <BindingMenu
              open={choosing}
              onOpenChange={setChoosing}
              environment={environment}
              binding={binding}
              effort={effort}
              language={language}
              onBinding={(next) => {
                setPicked(completeChoice(environment, next));
              }}
              onEffort={setEffort}
            />
          }
        />
      </div>
    </div>
  );
}
