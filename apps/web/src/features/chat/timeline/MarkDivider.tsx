import { memo } from "react";
import type { ThreadMark } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { Divider } from "./Divider";

export const MarkDivider = memo(function MarkDivider({ mark }: { readonly mark: ThreadMark }) {
  const text = useText();
  const label =
    mark.kind === "switched"
      ? text.timeline.marks.switched(mark.detail ?? "")
      : text.timeline.marks[mark.kind];
  return (
    <div data-slot="mark" data-kind={mark.kind} className="py-2.5">
      <Divider tone={mark.kind === "compactFailed" ? "failed" : "plain"}>
        <span className={mark.kind === "compacting" ? "ink-busy" : undefined}>
          {mark.kind === "compactFailed" && mark.detail !== null
            ? `${label} · ${mark.detail}`
            : label}
        </span>
      </Divider>
    </div>
  );
});
