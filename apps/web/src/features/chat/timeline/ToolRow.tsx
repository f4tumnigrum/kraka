import { X } from "lucide-react";
import { memo, useMemo } from "react";
import { type ThreadTool, toolLine } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Row } from "./Row";
import { CommandTail } from "./tools/CommandTail";
import { ToolCard } from "./tools/ToolCard";
import { ToolFactView } from "./tools/ToolFactView";
import { workIcons } from "./tool-icons";
import { durationLabel } from "./words";

const none: readonly ThreadTool[] = [];
const slow = 10_000;

export const ToolRow = memo(function ToolRow({
  tool,
  nested = none,
  live = false,
}: {
  readonly tool: ThreadTool;
  readonly nested?: readonly ThreadTool[];
  readonly live?: boolean;
}) {
  const text = useText();
  const failed = tool.status === "failed";
  const running = tool.status === "running";
  const [open, toggle] = useOpen(`tool:${tool.id}`, failed && tool.kind === "command");
  const line = useMemo(() => toolLine(tool), [tool]);
  const inner = useMemo(
    () => nested.filter((item) => item.parentId === tool.id),
    [nested, tool.id],
  );
  const span = tool.endedAt === null ? null : tool.endedAt - tool.at;
  return (
    <div data-slot="tool" data-kind={tool.kind} data-status={tool.status} className="min-w-0">
      <Row
        icon={workIcons[tool.kind]}
        label={running ? text.timeline.doing[tool.kind] : text.timeline.did[tool.kind]}
        subject={line.title}
        aside={line.aside}
        code={line.code}
        fact={line.fact === null ? null : <ToolFactView fact={line.fact} />}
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
        meta={span === null ? null : durationLabel(text, span)}
        lasting={span !== null && span >= slow}
        open={open}
        onToggle={toggle}
      >
        <ToolCard
          tool={tool}
          steps={
            inner.length === 0 ? null : (
              <div className="flex min-w-0 flex-col">
                {inner.map((item) => (
                  <ToolRow key={item.id} tool={item} nested={nested} />
                ))}
              </div>
            )
          }
        />
      </Row>
      {!open && running && live && tool.kind === "command" ? <CommandTail tool={tool} /> : null}
    </div>
  );
});
