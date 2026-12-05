import { ListTodo } from "lucide-react";
import { memo } from "react";
import { type ThreadPlan, planProgress } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Row } from "./Row";
import { PlanSteps } from "./tools/PlanSteps";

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
      <PlanSteps steps={plan.steps} />
    </Row>
  );
});
