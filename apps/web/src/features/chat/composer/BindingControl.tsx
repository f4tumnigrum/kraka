import { useState } from "react";
import {
  type Conversation,
  type Environment,
  type ExecutorChoice,
  type Language,
  type ModelChoice,
  choiceOf,
  sameExecutor,
} from "@kraka/interface-core";
import type { EnvironmentAccess } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";
import { BindingMenu, executorName } from "./BindingMenu";
import { HandoffDialog } from "./HandoffDialog";

export function BindingControl({
  platform,
  environment,
  conversation,
  language,
  locked,
  open,
  onOpenChange,
}: {
  readonly platform: EnvironmentAccess<
    "state" | "previewHandoff" | "commitHandoff" | "interruptTurn"
  >;
  readonly environment: Environment;
  readonly conversation: Conversation;
  readonly language: Language;
  readonly locked: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const text = useText();
  const [selection, setSelection] = useState<{
    readonly seq: number | undefined;
    readonly model: ModelChoice | undefined;
    readonly effort: string | null;
  } | null>(null);
  const [handoff, setHandoff] = useState<ExecutorChoice | null>(null);
  const current = choiceOf(conversation);
  const seq = conversation.binding_seq;
  const staged = selection?.seq === seq ? selection : null;
  const binding =
    current?.executor === "kernel" && staged?.model ? { ...current, model: staged.model } : current;
  return (
    <>
      <BindingMenu
        open={open}
        onOpenChange={onOpenChange}
        environment={environment}
        binding={binding}
        side="top"
        handoffReason={conversation.parent ? text.handoff.child : (locked ?? undefined)}
        effort={staged?.effort ?? null}
        language={language}
        onBinding={(next) => {
          if (current !== null && sameExecutor(current, next)) {
            if (next.model) {
              setSelection({ seq, model: next.model, effort: null });
            }
          } else {
            setHandoff(next);
          }
        }}
        onEffort={(effort) => {
          setSelection({ seq, model: staged?.model, effort });
        }}
      />
      {handoff === null ? null : (
        <HandoffDialog
          client={platform.environment}
          conversation={conversation}
          to={handoff}
          name={executorName(
            text,
            handoff,
            environment.executors.find((row) => row.executor === handoff.executor),
          )}
          language={language}
          onClose={() => {
            setHandoff(null);
          }}
        />
      )}
    </>
  );
}
