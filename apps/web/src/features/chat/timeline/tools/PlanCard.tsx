import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { Prose } from "../Prose";
import { PlanSteps } from "./PlanSteps";
import { caption, card, inset, strip } from "./tool-chrome";

export function PlanCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "plan" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  return (
    <div data-slot="tool-card" data-kind="plan" className={card}>
      {view.document === null ? null : (
        <div className={`${inset} tool-prose max-h-96 overflow-y-auto px-3 py-2`}>
          <Prose text={view.document} live={false} />
        </div>
      )}
      {view.steps.length === 0 ? null : (
        <div className="px-2.5 py-2">
          <PlanSteps steps={view.steps} />
        </div>
      )}
      {view.document === null && view.steps.length === 0 ? (
        <p className={`${strip} ${caption}`}>
          {pending || tool.status === "running" ? text.timeline.loading : text.timeline.noOutput}
        </p>
      ) : null}
    </div>
  );
}
