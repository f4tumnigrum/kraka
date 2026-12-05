import {
  type PublishProgress,
  type StepState,
  type Text,
  publishOutcome,
  publishSteps,
} from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { primaryButton, quietButton, well } from "./repo-chrome";

function stateWord(text: Text, state: StepState): string {
  return state.kind === "skipped"
    ? text.repo.stepStates.noChanges
    : text.repo.stepStates[state.kind];
}

const fills: Readonly<Record<StepState["kind"], string>> = {
  waiting: "bg-foreground/[0.10]",
  running: "bg-(--highlight)/55",
  verifying: "bg-(--highlight)/55",
  done: "bg-foreground/80",
  failed: "bg-destructive",
  skipped: "bg-foreground/25",
};

export function PublishSteps({
  progress,
  onDismiss,
}: {
  readonly progress: PublishProgress;
  readonly onDismiss: () => void;
}) {
  const text = useText();
  const outcome = publishOutcome(progress);
  const shown = publishSteps.filter((step) => {
    const state = progress.steps[step];
    return !(state.kind === "skipped" && state.reason === "omitted");
  });
  const failed = publishSteps
    .map((step) => progress.steps[step])
    .find((state) => state.kind === "failed");
  return (
    <div
      className={cn(well, "flex flex-col gap-3 p-3")}
      data-slot="publish-steps"
      data-outcome={outcome}
    >
      <span aria-hidden className="flex gap-1">
        {shown.map((step) => (
          <span
            key={step}
            className={cn("h-1 flex-1 rounded-sm", fills[progress.steps[step].kind])}
          />
        ))}
      </span>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
        {shown.map((step) => {
          const state = progress.steps[step];
          const active = state.kind === "running" || state.kind === "verifying";
          return (
            <li
              key={step}
              data-step={step}
              data-state={state.kind}
              className="flex min-w-0 items-baseline justify-between gap-3"
            >
              <span
                className={cn(
                  "min-w-0 text-ui-label font-medium [overflow-wrap:anywhere]",
                  state.kind === "waiting" ? "text-muted-foreground" : "text-foreground",
                  active && "ink-busy",
                )}
              >
                {text.repo.steps[step]}
                {step === "pull" && progress.pull !== null ? (
                  <span className="pl-1.5 tabular-nums">{`#${String(progress.pull)}`}</span>
                ) : null}
              </span>
              <span
                className={cn(
                  "shrink-0 text-ui-caption",
                  state.kind === "failed" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {stateWord(text, state)}
              </span>
            </li>
          );
        })}
      </ol>
      {failed?.kind === "failed" ? (
        <p role="alert" className="text-ui-caption text-destructive [overflow-wrap:anywhere]">
          {failed.reason}
        </p>
      ) : null}
      {outcome === "running" ? null : (
        <div className="flex justify-end">
          <button
            type="button"
            className={outcome === "failed" ? primaryButton : quietButton}
            onClick={onDismiss}
          >
            {outcome === "failed" ? text.repo.retry : text.repo.dismiss}
          </button>
        </div>
      )}
    </div>
  );
}
