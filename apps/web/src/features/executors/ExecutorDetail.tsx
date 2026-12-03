import {
  type ExecutorInstance,
  type Language,
  type QuotaAccount,
  problemOf,
} from "@kraka/interface-core";
import { Wrench } from "lucide-react";
import { useState } from "react";
import { Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { ExecutorAccount } from "./ExecutorAccount";
import { ExecutorBasics } from "./ExecutorBasics";
import { ExecutorDefaults } from "./ExecutorDefaults";
import { ExecutorFootnote } from "./ExecutorFootnote";
import { ExecutorHeader } from "./ExecutorHeader";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorModels } from "./ExecutorModels";
import { ExecutorProgram } from "./ExecutorProgram";
import { ExecutorStep } from "./ExecutorStep";
import { ExecutorVariables } from "./ExecutorVariables";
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
  const [forgetting, setForgetting] = useState(false);
  const { detail, readiness } = instance;
  const problem = problemOf(readiness);
  const stepped = problem !== null && problem !== "disabled";
  const edit = useExecutorEdit(help, instance.id, detail.canEdit && help.owner, language);
  return (
    <div
      data-slot="executor-detail"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      className="flex min-w-0 flex-col gap-3"
    >
      <ExecutorHeader instance={instance} onBack={onBack} />
      {stepped ? (
        <Section icon={Wrench} title={text.executors.next} data-section="next">
          <div className="px-2.5 py-2.5">
            <ExecutorStep instance={instance} help={help} />
          </div>
        </Section>
      ) : null}
      <ExecutorBasics instance={instance} help={help} edit={edit} />
      <ExecutorAccount
        instance={instance}
        plan={quota?.plan ?? null}
        help={help}
        signedOut={problem === "signedOut"}
      />
      {problem === "missing" ? null : <ExecutorDefaults instance={instance} edit={edit} />}
      <ExecutorModels instance={instance} edit={edit} language={language} />
      <ExecutorProgram instance={instance} edit={edit} />
      <ExecutorVariables
        key={instance.id}
        variables={detail.variables}
        allowed={edit.allowed}
        note={edit.failed("variables")}
        onCommit={(variables) => edit.apply("variables", { variables })}
      />
      <ExecutorFootnote
        instance={instance}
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
