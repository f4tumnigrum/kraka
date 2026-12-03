import { type ExecutorInstance, type Language, problemOf } from "@kraka/interface-core";
import { ChevronDown, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { ConfirmDialog } from "../../design-system/dialogs";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorStep } from "./ExecutorStep";

export function ExecutorSetting({
  instance,
  help,
  language,
  now,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  const words = text.executors;
  const problem = problemOf(instance.readiness);
  const [open, setOpen] = useState(problem !== null && problem !== "disabled");
  const [forgetting, setForgetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const region = useId();
  const Mark = familyMarks[instance.family];
  const { detail, readiness } = instance;
  const state = words.states[problem ?? readiness.state];
  const facts = [
    detail.version,
    detail.source === "added" ? words.added : words.found,
    readiness.checkedAt === null
      ? null
      : words.checked(timeLabel(text, language, now, readiness.checkedAt)),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <div
      data-slot="executor-setting"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      className="flex min-w-0 flex-col rounded-lg px-2.5 py-1.5"
    >
      <div className="flex min-h-9 min-w-0 items-center gap-2.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? region : undefined}
          className="group/lead flex min-w-0 flex-1 items-center gap-2.5 rounded-sm text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={() => {
            setOpen(!open);
          }}
        >
          <Mark className={cn("size-4 shrink-0", problem !== null && "opacity-60")} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="min-w-0 truncate text-ui-body text-foreground/88">
              {instance.name}
            </span>
            <span className="min-w-0 truncate text-ui-caption text-muted-foreground">{facts}</span>
          </span>
          <span
            className={cn(
              "shrink-0 text-ui-caption",
              problem === null ? "text-muted-foreground" : "text-foreground/80",
            )}
          >
            {state}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3 shrink-0 stroke-[1.9] text-muted-foreground/60 transition-transform duration-150 group-hover/lead:text-foreground",
              !open && "-rotate-90",
            )}
          />
        </button>
        {detail.canDisable && help.owner ? (
          <Switch
            size="sm"
            aria-label={instance.enabled ? words.turnOff : words.turnOn}
            checked={instance.enabled}
            onCheckedChange={(on) => {
              help.client.setEnabled(instance.id, on).catch(() => undefined);
            }}
          />
        ) : null}
      </div>
      {open ? (
        <div id={region} className="flex min-w-0 flex-col gap-2 pt-1 pb-1 pl-[1.625rem]">
          {detail.program === null && detail.account === null ? null : (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ui-caption">
              {detail.program === null ? null : (
                <>
                  <dt className="text-muted-foreground">{words.program}</dt>
                  <dd className="m-0 flex min-w-0 font-mono text-code">
                    <MiddleText text={detail.program} tail={16} />
                  </dd>
                </>
              )}
              {detail.account === null ? null : (
                <>
                  <dt className="text-muted-foreground">{words.account}</dt>
                  <dd className="m-0 min-w-0 truncate">{detail.account}</dd>
                </>
              )}
            </dl>
          )}
          {problem === null || problem === "disabled" ? null : (
            <ExecutorStep instance={instance} help={help} />
          )}
          {detail.canForget && help.owner ? (
            <div className="-ml-1.5">
              <Button
                variant="ghost"
                size="xs"
                className={askQuiet}
                onClick={() => {
                  setForgetting(true);
                }}
              >
                {words.forget}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={forgetting}
        icon={Trash2}
        title={words.forgetTitle(instance.name)}
        description={words.forgetBody}
        cancel={words.cancel}
        confirm={words.forget}
        busy={busy}
        onOpenChange={setForgetting}
        onConfirm={() => {
          setBusy(true);
          help.client
            .forget(instance.id)
            .catch(() => undefined)
            .finally(() => {
              setBusy(false);
              setForgetting(false);
            });
        }}
      />
    </div>
  );
}
