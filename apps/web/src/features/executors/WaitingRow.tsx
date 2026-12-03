import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { familyMarks } from "../../components/marks/marks";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { menuItem } from "../repo/repo-chrome";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorStep } from "./ExecutorStep";

export function WaitingRow({
  instance,
  help,
  open,
  onOpen,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
}) {
  const text = useText();
  const Mark = familyMarks[instance.family];
  const problem = problemOf(instance.readiness);
  const state = text.executors.states[problem ?? instance.readiness.state];
  return (
    <div
      data-slot="waiting-executor"
      data-open={open ? "" : undefined}
      className={cn("flex min-w-0 flex-col rounded-[calc(var(--radius)-2px)]", open && "pb-2")}
    >
      <button
        type="button"
        aria-expanded={open}
        className={cn(
          menuItem,
          "min-h-7 gap-2 px-2 text-ui-label text-muted-foreground pointer-coarse:min-h-9",
          open && "text-foreground",
        )}
        onClick={() => {
          onOpen(!open);
        }}
      >
        <Mark className="size-3.5 shrink-0 opacity-60" />
        <span className="min-w-0 flex-1 truncate">{instance.name}</span>
        <span className="shrink-0 text-ui-micro text-muted-foreground">{state}</span>
      </button>
      {open ? (
        <div className="pr-2 pl-[1.875rem]">
          <ExecutorStep instance={instance} help={help} />
        </div>
      ) : null}
    </div>
  );
}
