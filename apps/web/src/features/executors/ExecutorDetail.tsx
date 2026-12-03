import {
  type ExecutorInstance,
  type Language,
  type QuotaAccount,
  problemOf,
} from "@kraka/interface-core";
import { ChevronLeft, Wrench } from "lucide-react";
import { useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { Button } from "../../components/ui/button";
import { LiquidGlass } from "../../components/ui/liquid-glass";
import { Badge } from "../../design-system/Badge";
import { Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { composerGlassIntensity } from "../chat/composer/chrome";
import { ExecutorAccount } from "./ExecutorAccount";
import { ExecutorDefaults } from "./ExecutorDefaults";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorModels } from "./ExecutorModels";
import { ExecutorName } from "./ExecutorName";
import { ExecutorProgram } from "./ExecutorProgram";
import { ExecutorStatusBadge } from "./ExecutorStatusBadge";
import { ExecutorStep } from "./ExecutorStep";
import { ExecutorSwitch } from "./ExecutorSwitch";
import { ForgetExecutor } from "./ForgetExecutor";
import { useExecutorEdit } from "./use-executor-edit";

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
  const { detail, readiness } = instance;
  const problem = problemOf(readiness);
  const stepped = problem !== null && problem !== "disabled";
  const edit = useExecutorEdit(help, instance.id, detail.canEdit && help.owner, language);
  const nameFailure = edit.failed("name");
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
            <ExecutorName
              name={instance.name}
              allowed={edit.allowed}
              onCommit={(name) => edit.apply("name", { name })}
            />
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <ExecutorStatusBadge instance={instance} />
              {detail.version === null ? null : <Badge>{detail.version}</Badge>}
              <Badge>{detail.source === "added" ? words.added : words.found}</Badge>
            </div>
            {nameFailure === null ? null : (
              <p role="alert" className="text-ui-micro text-destructive">
                {nameFailure}
              </p>
            )}
          </div>
          <ExecutorSwitch instance={instance} help={help} />
        </header>
      </LiquidGlass>
      {stepped ? (
        <Section icon={Wrench} title={words.next} data-section="next">
          <div className="px-2.5 py-2.5">
            <ExecutorStep instance={instance} help={help} />
          </div>
        </Section>
      ) : null}
      <ExecutorAccount
        instance={instance}
        quota={quota}
        help={help}
        language={language}
        now={now}
        signedOut={problem === "signedOut"}
      />
      {problem === "missing" ? null : <ExecutorDefaults instance={instance} edit={edit} />}
      <ExecutorModels instance={instance} edit={edit} language={language} />
      <ExecutorProgram
        instance={instance}
        edit={edit}
        help={help}
        language={language}
        now={now}
        checks={!stepped}
        onForget={
          detail.canForget && help.owner
            ? () => {
                setForgetting(true);
              }
            : null
        }
      />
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
