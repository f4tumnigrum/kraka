import { ListTodo } from "lucide-react";
import type { Ask } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import type { ApprovalDecision } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";
import { Markdown } from "../timeline/Markdown";
import { onceOf } from "./ApprovalAsk";
import { cn } from "../../../lib/utils";
import { type AskFrame, AskNote, AskStrip, AskTitle, askWell } from "./AskStrip";

export function PlanAsk({
  ask,
  frame,
  busy,
  onDecide,
}: {
  readonly ask: Extract<Ask, { kind: "plan" }>;
  readonly frame: AskFrame;
  readonly busy: boolean;
  readonly onDecide: (decision: ApprovalDecision) => void;
}) {
  const text = useText();
  const once = onceOf(ask.body);
  return (
    <AskStrip
      frame={frame}
      icon={ListTodo}
      lead={
        <>
          {ask.request.from === null ? null : <AskNote>{ask.request.from}</AskNote>}
          <AskTitle>{text.asks.kinds.plan}</AskTitle>
        </>
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              onDecide({ key: once, decision: "deny", scope: "once" });
            }}
          >
            {text.asks.revisePlan}
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              onDecide({ key: once, decision: "allow", scope: "once" });
            }}
          >
            {text.asks.approvePlan}
          </Button>
        </>
      }
    >
      <div
        data-slot="ask-plan"
        className={cn(
          askWell,
          "scrollbar-none max-h-[min(13rem,36dvh)] overflow-y-auto px-2 py-1.5 [&>.md]:text-foreground/85",
        )}
      >
        <Markdown text={ask.body.plan ?? ""} live={false} muted />
      </div>
    </AskStrip>
  );
}
