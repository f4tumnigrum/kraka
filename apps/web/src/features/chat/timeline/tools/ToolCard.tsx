import { type ReactNode, useMemo } from "react";
import { type ThreadTool, plainOutput, toolView } from "@kraka/interface-core";
import { AgentCard } from "./AgentCard";
import { CommandCard } from "./CommandCard";
import { EditCard } from "./EditCard";
import { FetchCard } from "./FetchCard";
import { OtherCard } from "./OtherCard";
import { PlanCard } from "./PlanCard";
import { ReadCard } from "./ReadCard";
import { SearchCard } from "./SearchCard";
import { SourcesCard } from "./SourcesCard";
import { ToolFailure } from "./ToolFailure";
import { useToolDetail } from "./tool-detail";

export function ToolCard({
  tool,
  steps,
}: {
  readonly tool: ThreadTool;
  readonly steps: ReactNode;
}) {
  const { detail, failed } = useToolDetail(tool);
  const view = useMemo(() => toolView(tool, detail), [tool, detail]);
  const pending = detail === null && !failed;
  if (
    tool.status === "failed" &&
    (view.kind === "read" ||
      view.kind === "search" ||
      view.kind === "fetch" ||
      view.kind === "webSearch" ||
      view.kind === "plan")
  ) {
    return <ToolFailure message={plainOutput(detail === null ? tool.output : detail.output)} />;
  }
  switch (view.kind) {
    case "command":
      return <CommandCard tool={tool} view={view} pending={pending} />;
    case "edit":
      return <EditCard tool={tool} view={view} pending={pending} />;
    case "read":
      return <ReadCard tool={tool} view={view} pending={pending} />;
    case "search":
      return <SearchCard tool={tool} view={view} pending={pending} />;
    case "webSearch":
      return <SourcesCard tool={tool} view={view} pending={pending} />;
    case "fetch":
      return <FetchCard tool={tool} view={view} pending={pending} />;
    case "agent":
      return <AgentCard tool={tool} view={view} steps={steps} pending={pending} />;
    case "plan":
      return <PlanCard tool={tool} view={view} pending={pending} />;
    case "other":
      return <OtherCard tool={tool} view={view} pending={pending} />;
  }
}
