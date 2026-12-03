import {
  type ExecutorGroup,
  type ExecutorInstance,
  type Language,
  type QuotaAccount,
  problemOf,
  stepView,
} from "@kraka/interface-core";
import { useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { QuotaMeter } from "../usage/QuotaMeter";
import { note } from "../usage/usage-chrome";
import { inkOf } from "../usage/usage-colors";
import { CommandLine } from "./CommandLine";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorMoreMenu } from "./ExecutorMoreMenu";
import { ExecutorStep } from "./ExecutorStep";
import { ExecutorSwitch } from "./ExecutorSwitch";
import { ForgetExecutor } from "./ForgetExecutor";

const shownModels = 4;

export function ExecutorCard({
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
  const [forgetting, setForgetting] = useState(false);
  const Mark = familyMarks[instance.family];
  const { detail, readiness, models } = instance;
  const problem = problemOf(readiness);
  const off = problem === "disabled";
  const absent = group === "absent";
  const quiet = off || absent;
  const program = detail.program;
  const step = stepView(readiness.step, help.owner);
  const lines = group === "installed" && !off ? (quota?.lines ?? []) : [];
  const lead = models.find((model) => model.isDefault) ?? models[0];
  const origin = detail.source === "added" ? words.added : words.found;
  const account = [detail.account, quota?.plan ?? null].filter((part) => part !== null).join(" · ");
  const caption = readiness.checking
    ? words.checking
    : off && !(detail.canDisable && help.owner)
      ? words.states.disabled
      : account === ""
        ? origin
        : account;
  return (
    <article
      data-slot="executor-setting"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      data-group={group}
      style={
        quiet
          ? undefined
          : {
              backgroundImage: `radial-gradient(130% 90% at 0% 0%, color-mix(in oklab, ${inkOf(instance.family)} 9%, transparent), transparent 62%)`,
            }
      }
      className={cn(
        "group/card flex min-w-0 flex-col rounded-xl p-3.5 forced-colors:border forced-colors:border-[CanvasText]",
        absent ? "bg-foreground/[0.03]" : "bg-(--sheet) [box-shadow:var(--sheet-shadow)]",
        group === "installed" && "min-h-[10.5rem]",
      )}
    >
      <div className="flex h-6 min-w-0 items-center gap-1.5">
        <Mark className={cn("size-6 shrink-0 transition-opacity", quiet && "opacity-40")} />
        <span className="min-w-0 flex-1" />
        {absent ? null : (
          <>
            <ExecutorMoreMenu
              name={instance.name}
              onRecheck={() => {
                help.client.recheck([instance.id]).catch(() => undefined);
              }}
              onCopyPath={
                program === null
                  ? null
                  : () => {
                      help.copy(program).catch(() => undefined);
                    }
              }
              onForget={
                detail.canForget && help.owner
                  ? () => {
                      setForgetting(true);
                    }
                  : null
              }
            />
            <ExecutorSwitch instance={instance} help={help} />
          </>
        )}
      </div>
      <h3 className="mt-3 flex min-w-0 items-baseline gap-2">
        <span
          className={cn(
            "min-w-0 truncate text-ui-body font-medium transition-colors",
            quiet ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {instance.name}
        </span>
        {detail.version === null ? null : (
          <span className={cn(note, "shrink-0")}>{detail.version}</span>
        )}
      </h3>
      {group === "attention" ? (
        <div className="mt-1 min-w-0">
          <ExecutorStep instance={instance} help={help} />
        </div>
      ) : absent ? (
        <div className="mt-0.5 min-w-0">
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
      ) : (
        <>
          <p
            className={cn(
              "mt-0.5 min-w-0 truncate text-ui-caption text-muted-foreground",
              readiness.checking && "ink-busy w-fit",
            )}
          >
            {caption}
          </p>
          <div className="flex min-h-3 min-w-0 flex-1 flex-col justify-end gap-1.5 pt-3">
            {lines.map((line) => (
              <QuotaMeter
                key={line.id}
                line={line}
                ink={inkOf(instance.family)}
                language={language}
                now={now}
              />
            ))}
          </div>
          {lead === undefined ? null : lines.length > 0 ? (
            <p
              title={models.map((model) => model.name).join("\n")}
              className={cn(note, "mt-3 flex min-w-0 items-baseline gap-1.5")}
            >
              <span className="min-w-0 truncate">{lead.name}</span>
              {models.length > 1 ? (
                <span className="shrink-0 text-muted-foreground/70">
                  +{String(models.length - 1)}
                </span>
              ) : null}
            </p>
          ) : (
            <ul className="m-0 flex min-w-0 list-none flex-col gap-0.5 p-0 text-ui-caption text-foreground/75">
              {[lead, ...models.filter((model) => model !== lead)]
                .slice(0, shownModels)
                .map((model) => (
                  <li key={model.id} className="min-w-0 truncate">
                    {model.name}
                  </li>
                ))}
              {models.length > shownModels ? (
                <li className={note}>+{String(models.length - shownModels)}</li>
              ) : null}
            </ul>
          )}
        </>
      )}
      <ForgetExecutor
        instanceId={instance.id}
        name={instance.name}
        help={help}
        open={forgetting}
        onOpenChange={setForgetting}
      />
    </article>
  );
}
