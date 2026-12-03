import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { useId, useRef } from "react";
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
  const region = useId();
  const lead = useRef<HTMLButtonElement>(null);
  return (
    <div
      data-slot="waiting-executor"
      data-open={open ? "" : undefined}
      className={cn("flex min-w-0 flex-col rounded-[calc(var(--radius)-2px)]", open && "pb-2")}
    >
      <button
        ref={lead}
        type="button"
        aria-expanded={open}
        aria-controls={open ? region : undefined}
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
        <fieldset
          id={region}
          aria-label={instance.name}
          className="m-0 min-w-0 border-0 p-0 pr-2 pl-[1.875rem]"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.stopPropagation();
            onOpen(false);
            lead.current?.focus();
          }}
        >
          <ExecutorStep instance={instance} help={help} />
        </fieldset>
      ) : null}
    </div>
  );
}
