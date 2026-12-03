import type { ReactNode } from "react";
import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { Prose } from "../Prose";
import { caption, card, heading, inset, strip } from "./tool-chrome";

export function AgentCard({
  tool,
  view,
  steps,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "agent" }>;
  readonly steps: ReactNode;
  readonly pending: boolean;
}) {
  const text = useText();
  const tools = text.timeline.tools;
  const report = view.report === null || view.report.trim() === "" ? null : view.report;
  return (
    <div data-slot="tool-card" data-kind="agent" className={card}>
      {view.prompt === null ? null : (
        <section className="min-w-0">
          <h4 className={heading}>{tools.task}</h4>
          <div className="tool-prose scrollbar-none max-h-40 min-w-0 overflow-y-auto px-2.5 pb-1.5">
            <Prose text={view.prompt} live={false} muted />
          </div>
        </section>
      )}
      {steps === null ? null : (
        <section className="min-w-0">
          <h4 className={heading}>{tools.steps}</h4>
          <div className="min-w-0 px-2.5 pb-1">{steps}</div>
        </section>
      )}
      {report === null ? (
        view.prompt === null && steps === null ? (
          <p className={`${strip} ${caption}`}>
            {pending || tool.status === "running" ? text.timeline.loading : text.timeline.noOutput}
          </p>
        ) : null
      ) : (
        <section className="min-w-0">
          <h4 className={heading}>{tools.report}</h4>
          <div className={`${inset} tool-prose max-h-96 overflow-y-auto px-3 py-2`}>
            <Prose text={report} live={false} />
          </div>
        </section>
      )}
    </div>
  );
}
