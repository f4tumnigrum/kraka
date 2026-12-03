import {
  type ExecutorInstance,
  type Language,
  type QuotaAccount,
  problemOf,
} from "@kraka/interface-core";
import { Boxes, ChevronLeft, Gauge, SquareTerminal, UserRound, Wrench } from "lucide-react";
import { useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { LiquidGlass } from "../../components/ui/liquid-glass";
import { Button } from "../../components/ui/button";
import { Badge } from "../../design-system/Badge";
import { ControlRow, Section } from "../../design-system/controls";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { composerGlassIntensity } from "../chat/composer/chrome";
import { QuotaMeter } from "../usage/QuotaMeter";
import { inkOf } from "../usage/usage-colors";
import { tokensLabel } from "../usage/usage-format";
import { CommandLine } from "./CommandLine";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorStatusBadge } from "./ExecutorStatusBadge";
import { ExecutorStep } from "./ExecutorStep";
import { ExecutorSwitch } from "./ExecutorSwitch";
import { FactRow } from "./FactRow";
import { ForgetExecutor } from "./ForgetExecutor";

export function ExecutorDetail({
  instance,
  quota,
  help,
  language,
  now,
  onBack,
}: {
  readonly instance: ExecutorInstance;
  readonly quota: QuotaAccount | null;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly now: number;
  readonly onBack: () => void;
}) {
  const text = useText();
  const words = text.executors;
  const [forgetting, setForgetting] = useState(false);
  const Mark = familyMarks[instance.family];
  const { detail, readiness, models } = instance;
  const problem = problemOf(readiness);
  const stepped = problem !== null && problem !== "disabled";
  const lines = problem === "disabled" ? [] : (quota?.lines ?? []);
  const plan = quota?.plan ?? null;
  return (
    <div
      data-slot="executor-detail"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="-ml-1.5">
        <Button variant="ghost" size="xs" className={askQuiet} onClick={onBack}>
          <ChevronLeft aria-hidden />
          {text.settings.executors}
        </Button>
      </div>
      <LiquidGlass
        intensity={composerGlassIntensity}
        className="mb-1 min-w-0 overflow-hidden rounded-xl shadow-none!"
      >
        <Mark
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-16 z-0 size-28 -translate-y-1/2 -rotate-6 opacity-[0.12] [mask-image:linear-gradient(to_left,black_25%,transparent)]"
        />
        <header className="relative z-10 flex min-h-[7.5rem] min-w-0 items-end gap-3 p-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h1 className="min-w-0 truncate text-heading">{instance.name}</h1>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <ExecutorStatusBadge instance={instance} />
              {detail.version === null ? null : <Badge>{detail.version}</Badge>}
              <Badge>{detail.source === "added" ? words.added : words.found}</Badge>
            </div>
          </div>
          <ExecutorSwitch instance={instance} help={help} />
        </header>
      </LiquidGlass>
      {stepped ? (
        <Section icon={Wrench} title={words.next}>
          <div className="px-2.5 py-2.5">
            <ExecutorStep instance={instance} help={help} />
          </div>
        </Section>
      ) : null}
      {detail.account === null && plan === null ? null : (
        <Section icon={UserRound} title={words.account}>
          {detail.account === null ? null : (
            <FactRow label={words.signedInAs}>
              <span className="min-w-0 truncate">{detail.account}</span>
            </FactRow>
          )}
          {plan === null ? null : <FactRow label={words.plan}>{plan}</FactRow>}
        </Section>
      )}
      {lines.length === 0 ? null : (
        <Section icon={Gauge} title={text.quota.remaining}>
          <div className="grid min-w-0 grid-cols-1 gap-x-8 gap-y-3 px-2.5 py-3 @min-[34rem]/roster:grid-cols-2">
            {lines.map((line) => (
              <QuotaMeter
                key={line.id}
                roomy
                line={line}
                ink={inkOf(instance.family)}
                language={language}
                now={now}
              />
            ))}
          </div>
        </Section>
      )}
      {models.length === 0 ? null : (
        <Section icon={Boxes} title={words.models}>
          {models.map((model) => (
            <FactRow key={model.id} label={model.name}>
              {model.contextWindowTokens === null ? null : (
                <span className="tabular-nums">
                  {words.context(tokensLabel(language, model.contextWindowTokens))}
                </span>
              )}
              {model.isDefault ? <Badge>{words.isDefault}</Badge> : null}
            </FactRow>
          ))}
        </Section>
      )}
      <Section
        icon={SquareTerminal}
        title={words.program}
        action={
          stepped ? undefined : (
            <Button
              variant="ghost"
              size="xs"
              disabled={readiness.checking}
              className={`${askQuiet} disabled:opacity-100`}
              onClick={() => {
                help.client.recheck([instance.id]).catch(() => undefined);
              }}
            >
              <span className={readiness.checking ? "ink-busy" : undefined}>
                {readiness.checking ? words.checking : words.checkAgain}
              </span>
            </Button>
          )
        }
      >
        {detail.program === null ? null : (
          <FactRow label={words.path}>
            <CommandLine quiet command={detail.program} onCopy={help.copy} />
          </FactRow>
        )}
        {detail.version === null ? null : (
          <FactRow label={words.version}>
            <span className="tabular-nums">{detail.version}</span>
          </FactRow>
        )}
        <FactRow label={words.source}>
          {detail.source === "added" ? words.added : words.found}
        </FactRow>
        {readiness.checkedAt === null ? null : (
          <FactRow label={words.lastChecked}>
            {timeLabel(text, language, now, readiness.checkedAt)}
          </FactRow>
        )}
        {detail.canForget && help.owner ? (
          <ControlRow
            title={words.forget}
            description={words.forgetBody}
            control={
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setForgetting(true);
                }}
              >
                {words.forget}
              </Button>
            }
          />
        ) : null}
      </Section>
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
