import type { Agent } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { ToolRow } from "../timeline/ToolRow";
import { ToolCard } from "../timeline/tools/ToolCard";

export function NativeAgentView({ agent }: { readonly agent: Extract<Agent, { kind: "native" }> }) {
  const text = useText();
  const inner = agent.steps.filter((step) => step.parentId === agent.tool.id);
  return (
    <div data-slot="native-agent" className="flex min-w-0 flex-col gap-2">
      <p className="m-0 px-1 text-ui-micro text-muted-foreground">{text.timeline.agents.native}</p>
      <ToolCard
        tool={agent.tool}
        steps={
          inner.length === 0 ? null : (
            <div className="flex min-w-0 flex-col">
              {inner.map((step) => (
                <ToolRow key={step.id} tool={step} nested={agent.steps} />
              ))}
            </div>
          )
        }
      />
    </div>
  );
}
