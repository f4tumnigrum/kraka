import { Brain } from "lucide-react";
import { memo } from "react";
import type { ThreadThought } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Prose, useStreamed } from "./Prose";
import { Row } from "./Row";

export const ThoughtRow = memo(function ThoughtRow({
  thought,
}: {
  readonly thought: ThreadThought;
}) {
  const text = useText();
  const [open, toggle] = useOpen(`thought:${thought.id}`);
  const streamed = useStreamed(thought.text, thought.streaming ? thought.id : null, true);
  const lines = streamed.text.split("\n").filter((line) => line.trim() !== "");
  const preview = (thought.streaming ? lines.at(-1) : lines[0]) ?? "";
  return (
    <Row
      icon={Brain}
      label={thought.streaming ? text.timeline.thinking : text.timeline.thought}
      subject={
        open
          ? null
          : preview
              .replace(/^[#>*\-\s]+/u, "")
              .replace(/[`*_]/gu, "")
              .slice(0, 200)
      }
      busy={thought.streaming}
      open={open}
      onToggle={toggle}
    >
      <Prose text={streamed.text} live={streamed.live} muted />
    </Row>
  );
});
