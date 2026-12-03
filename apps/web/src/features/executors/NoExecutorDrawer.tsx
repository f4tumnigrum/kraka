import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { familyMarks } from "../../components/marks/marks";
import { useText } from "../../shared/i18n/text";
import { ComposerDrawer } from "../chat/composer/ComposerDrawer";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorStep } from "./ExecutorStep";

export function NoExecutorDrawer({
  instance,
  help,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
}) {
  const text = useText();
  const Mark = familyMarks[instance.family];
  const problem = problemOf(instance.readiness);
  const state = text.executors.states[problem ?? instance.readiness.state];
  return (
    <ComposerDrawer kind="executor" label={text.executors.noneReady}>
      <header className="flex h-8 min-w-0 items-center gap-2 pr-2 pl-3">
        <Mark aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate text-ui-label text-foreground">
          {text.executors.title(instance.name, state)}
        </span>
      </header>
      <div className="pr-3 pb-2.5 pl-[2.125rem]">
        <ExecutorStep instance={instance} help={help} />
      </div>
    </ComposerDrawer>
  );
}
