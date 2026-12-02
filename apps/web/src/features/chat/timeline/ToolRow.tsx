import { X } from "lucide-react";
import { memo } from "react";
import type { ThreadTool } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Row } from "./Row";
import { ToolDetailView } from "./ToolDetailView";
import { workIcons } from "./tool-icons";
import { durationLabel } from "./words";

export const ToolRow = memo(function ToolRow({
  tool,
  live = false,
}: {
  readonly tool: ThreadTool;
  readonly live?: boolean;
}) {
  const text = useText();
  const failed = tool.status === "failed";
  const running = tool.status === "running";
  const [open, toggle] = useOpen(`tool:${tool.id}`);
  const verb = running ? text.timeline.doing[tool.kind] : text.timeline.did[tool.kind];
  const subject = tool.kind === "other" ? (tool.name ?? tool.subject) : tool.subject;
  return (
    <Row
      icon={workIcons[tool.kind]}
      label={verb}
      subject={subject}
      code={tool.kind !== "webSearch" && tool.kind !== "agent" && tool.kind !== "other"}
      busy={running && live}
      mark={
        failed ? (
          <span className="flex shrink-0 items-center gap-1 text-ui-micro text-destructive">
            <X aria-hidden className="size-3 stroke-2" />
            {tool.exitCode === null || tool.exitCode === 0
              ? null
              : text.timeline.exitCode(tool.exitCode)}
          </span>
        ) : null
      }
      meta={tool.endedAt === null ? null : durationLabel(text, tool.endedAt - tool.at)}
      open={open}
      onToggle={toggle}
    >
      <ToolDetailView tool={tool} />
    </Row>
  );
});
