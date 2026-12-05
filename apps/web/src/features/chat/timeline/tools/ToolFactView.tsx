import type { ToolFact } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { DiffStat } from "../DiffView";

export function ToolFactView({ fact }: { readonly fact: ToolFact }) {
  const text = useText();
  if (fact.type === "lines") {
    return <DiffStat added={fact.added} removed={fact.removed} />;
  }
  const tools = text.timeline.tools;
  const label =
    fact.type === "range"
      ? fact.last === null
        ? tools.linesFrom(fact.first)
        : tools.lines(fact.first, fact.last)
      : fact.type === "matches"
        ? tools.matches(fact.count)
        : fact.type === "sources"
          ? tools.sources(fact.count)
          : fact.type === "files"
            ? tools.files(fact.count)
            : `${String(fact.done)}/${String(fact.total)}`;
  return <span className="shrink-0 text-ui-micro tabular-nums opacity-75">{label}</span>;
}
