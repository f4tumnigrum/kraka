import {
  type ExecutorGroup,
  type ExecutorInstance,
  type Language,
  type QuotaAccount,
  problemOf,
} from "@kraka/interface-core";
import { ChevronDown, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { Switch } from "../../components/ui/switch";
import { ConfirmDialog } from "../../design-system/dialogs";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { ExecutorFacts } from "./ExecutorFacts";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorStep } from "./ExecutorStep";

export function ExecutorRow({
  instance,
  group,
  quota,
  help,
  language,
  now,
}: {
  readonly instance: ExecutorInstance;
  readonly group: ExecutorGroup;
  readonly quota: QuotaAccount | null;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  const words = text.executors;
  const [open, setOpen] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const region = useId();
  const Mark = familyMarks[instance.family];
  const { detail, readiness } = instance;
  const problem = problemOf(readiness);
  const off = problem === "disabled";
  const toggles = detail.canDisable && help.owner && group !== "absent";
  const forgets = detail.canForget && help.owner;
  const known =
    detail.program !== null ||
    instance.models.length > 0 ||
    (quota?.lines.length ?? 0) > 0 ||
    forgets;
  const folds = known || group === "absent";
  const facts = [detail.account, quota?.plan ?? null, detail.version]
    .filter((part) => part !== null)
    .join(" · ");
  const caption =
    group !== "installed"
      ? ""
      : readiness.checking
        ? words.checking
        : off && !toggles
          ? words.states.disabled
          : facts;
  const quiet = off || group === "absent";
  const lead = (
    <>
      <Mark className={cn("size-[18px] shrink-0 transition-opacity", quiet && "opacity-45")} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "min-w-0 truncate text-ui-body transition-colors",
            quiet ? "text-muted-foreground" : "text-foreground/88",
          )}
        >
          {instance.name}
        </span>
        {caption === "" ? null : (
          <span
            className={cn(
              "min-w-0 truncate text-ui-caption text-muted-foreground",
              readiness.checking && "ink-busy w-fit",
            )}
          >
            {caption}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div
      data-slot="executor-setting"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      data-group={group}
      className="group/row @container/facts flex min-w-0 flex-col rounded-lg px-2.5"
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-2.5",
          caption === "" ? "min-h-10" : "min-h-[3.25rem]",
        )}
      >
        {folds ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? region : undefined}
            className="group/lead flex min-w-0 flex-1 items-center gap-2.5 self-stretch rounded-sm text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
            onClick={() => {
              setOpen(!open);
            }}
          >
            {lead}
            <ChevronDown
              aria-hidden
              className={cn(
                "size-3 shrink-0 stroke-[1.9] text-muted-foreground transition-[opacity,rotate] duration-150 group-hover/row:opacity-70 group-focus-visible/lead:opacity-70 pointer-coarse:opacity-70",
                open ? "opacity-70" : "-rotate-90 opacity-0",
              )}
            />
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">{lead}</div>
        )}
        {toggles ? (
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
      {group === "attention" || (group === "absent" && open) ? (
        <div className="-mt-1 pb-2.5 pl-7">
          <ExecutorStep instance={instance} help={help} />
        </div>
      ) : null}
      {open && known ? (
        <div id={region} className="pt-0.5 pb-2 pl-7">
          <ExecutorFacts
            instance={instance}
            quota={quota}
            language={language}
            now={now}
            onForget={
              forgets
                ? () => {
                    setForgetting(true);
                  }
                : null
            }
          />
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
