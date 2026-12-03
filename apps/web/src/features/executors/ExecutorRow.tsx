import {
  type ExecutorGroup,
  type ExecutorInstance,
  type Language,
  type QuotaAccount,
  problemOf,
  stepView,
} from "@kraka/interface-core";
import { useId, useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { note } from "../usage/usage-chrome";
import { inkOf } from "../usage/usage-colors";
import { CommandLine } from "./CommandLine";
import { rosterDrop, rosterGrid } from "./executor-chrome";
import { ExecutorFacts } from "./ExecutorFacts";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorLead } from "./ExecutorLead";
import { ExecutorLimit } from "./ExecutorLimit";
import { ExecutorStep } from "./ExecutorStep";
import { ExecutorSwitch } from "./ExecutorSwitch";
import { ForgetExecutor } from "./ForgetExecutor";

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
  const region = useId();
  const { detail, readiness } = instance;
  const problem = problemOf(readiness);
  const off = problem === "disabled";
  const forgets = detail.canForget && help.owner;
  const folds =
    group !== "absent" && (detail.program !== null || instance.models.length > 0 || forgets);
  const lead = (
    <ExecutorLead
      family={instance.family}
      name={instance.name}
      quiet={off || group === "absent"}
      open={open}
      region={region}
      onOpen={folds ? setOpen : null}
      className={group === "attention" ? "@max-[36rem]/roster:col-span-2" : undefined}
    />
  );
  const step = stepView(readiness.step, help.owner);
  const account = [detail.account, quota?.plan ?? null].filter((part) => part !== null).join(" · ");
  return (
    <div
      data-slot="executor-setting"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      data-group={group}
      className="group/row flex min-w-0 flex-col"
    >
      {group === "attention" ? (
        <div className={cn(rosterGrid, "items-start")}>
          {lead}
          <div
            className={cn(
              "col-span-2 min-w-0 pt-[9px] pb-1",
              rosterDrop,
              "@max-[36rem]/roster:pt-0",
            )}
          >
            <ExecutorStep instance={instance} help={help} />
          </div>
          <div className="flex h-9 items-center justify-end">
            <ExecutorSwitch instance={instance} help={help} />
          </div>
        </div>
      ) : group === "installed" ? (
        <div className={cn(rosterGrid, "text-ui-caption")}>
          {lead}
          <span
            className={cn(
              "min-w-0 truncate text-muted-foreground",
              rosterDrop,
              readiness.checking && "ink-busy w-fit",
            )}
          >
            {readiness.checking
              ? words.checking
              : off && !(detail.canDisable && help.owner)
                ? words.states.disabled
                : account}
          </span>
          <span className={cn(note, "min-w-0 truncate text-end")}>{detail.version}</span>
          <ExecutorSwitch instance={instance} help={help} />
        </div>
      ) : (
        <div className={cn(rosterGrid, "text-ui-caption")}>
          {lead}
          <div className={cn("col-span-2 min-w-0", rosterDrop)}>
            {step.command !== null ? (
              <CommandLine quiet command={step.command} onCopy={help.copy} />
            ) : step.url !== null ? (
              <Button
                variant="ghost"
                size="xs"
                className={cn(askQuiet, "-ml-1.5")}
                onClick={() => {
                  if (step.url !== null) help.open(step.url);
                }}
              >
                {words.download}
              </Button>
            ) : null}
          </div>
          <span />
        </div>
      )}
      {group === "installed" && !off
        ? (quota?.lines ?? []).map((line) => (
            <ExecutorLimit
              key={line.id}
              line={line}
              ink={inkOf(instance.family)}
              language={language}
              now={now}
            />
          ))
        : null}
      {open && folds ? (
        <ExecutorFacts
          id={region}
          instance={instance}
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
      ) : null}
      <ForgetExecutor
        instanceId={instance.id}
        name={instance.name}
        help={help}
        open={forgetting}
        onOpenChange={setForgetting}
      />
    </div>
  );
}
