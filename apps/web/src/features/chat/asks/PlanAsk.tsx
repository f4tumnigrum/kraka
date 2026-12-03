import { ListTodo } from "lucide-react";
import type { Ask } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import type { ApprovalDecision } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";
import { Markdown } from "../timeline/Markdown";
import { onceOf } from "./ApprovalAsk";
import { cn } from "../../../lib/utils";
import {
  type AskFrame,
  AskNote,
  AskSource,
  AskStrip,
  AskTitle,
  askPrimary,
  askQuiet,
  askWell,
} from "./AskStrip";
import { useTimelineScope } from "../timeline/timeline-context";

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
  const { openAgent } = useTimelineScope();
  const once = onceOf(ask.body);
  return (
    <AskStrip
      frame={frame}
      icon={ListTodo}
      source={
        ask.request.from === null ? null : (
          <AskSource
            title={ask.request.from}
            onOpen={() => {
              if (ask.request.threadId !== null) {
                openAgent({ kind: "thread", threadId: ask.request.threadId });
              }
            }}
          />
        )
      }
      lead={
        <>
          <AskTitle>{text.asks.kinds.plan}</AskTitle>
        </>
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="xs"
            className={askQuiet}
            disabled={busy}
            onClick={() => {
              onDecide({ key: once, decision: "deny", scope: "once" });
            }}
          >
            {text.asks.revisePlan}
          </Button>
          <Button
            size="xs"
            className={askPrimary}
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
