import { Check, Circle, CircleDot, ListTodo } from "lucide-react";
import { memo } from "react";
import { type ThreadPlan, planProgress } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Row } from "./Row";

export const PlanRow = memo(function PlanRow({ plan }: { readonly plan: ThreadPlan }) {
  const text = useText();
  const [open, toggle] = useOpen(`plan:${plan.id}`);
  const progress = planProgress(plan);
  return (
    <Row
      icon={ListTodo}
      label={text.timeline.planProgress(progress.done, progress.total)}
      subject={open ? null : progress.current}
      open={open}
      onToggle={toggle}
    >
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-ui-label">
        {plan.steps.map((step) => {
          const Icon =
            step.state === "complete" ? Check : step.state === "active" ? CircleDot : Circle;
          return (
            <li
              key={step.id}
              data-state={step.state}
              className={cn(
                "flex min-w-0 items-start gap-2",
                step.state === "complete"
                  ? "text-muted-foreground"
                  : step.state === "active"
                    ? "text-foreground"
                    : "text-foreground/75",
              )}
            >
              <Icon
                aria-hidden
                className={cn(
                  "mt-[0.2em] size-3.5 shrink-0",
                  step.state === "complete" ? "stroke-[2.2]" : "stroke-[1.8]",
                  step.state === "active" && "text-(--highlight)",
                )}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">{step.text}</span>
            </li>
          );
        })}
      </ul>
    </Row>
  );
});
