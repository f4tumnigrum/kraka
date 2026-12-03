import { type ThreadTool, toolView } from "@kraka/interface-core";
import { useToolDetail } from "./tool-detail";

const kept = 3;

export function CommandTail({ tool }: { readonly tool: ThreadTool }) {
  const { detail } = useToolDetail(tool);
  const view = toolView(tool, detail);
  const output = view.kind === "command" ? (view.output ?? "") : "";
  const rows = output.split("\n").filter((row) => row.trim() !== "");
  const tail = rows.slice(-kept);
  if (tail.length === 0) {
    return null;
  }
  return (
    <pre
      data-slot="command-tail"
      aria-hidden
      className="m-0 mb-1 ml-[1.375rem] min-w-0 overflow-hidden font-mono text-code text-muted-foreground/80"
    >
      {tail.map((row, index) => (
        <span key={`${String(rows.length - tail.length + index)}`} className="block truncate">
          {row}
        </span>
      ))}
    </pre>
  );
}
