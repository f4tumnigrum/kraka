import type { DiffFile, ThreadTool, ToolView } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { ChangeRow } from "../ChangeRow";
import { DiffView } from "../DiffView";
import { useOpen } from "../open";
import { caption, card, strip } from "./tool-chrome";

const diffShape =
  "min-w-0 [&_.diff-scroll]:max-h-96 [&_.diff-scroll]:overflow-y-auto [&_.diff-view]:rounded-md [&_.diff-view]:bg-card dark:[&_.diff-view]:bg-background/60";

function FileRow({
  tool,
  file,
  first,
}: {
  readonly tool: ThreadTool;
  readonly file: DiffFile;
  readonly first: boolean;
}) {
  const [open, toggle] = useOpen(`tool:${tool.id}:${file.path}`, first);
  return <ChangeRow file={file} open={open} onToggle={toggle} />;
}

export function EditCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "edit" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const [only] = view.files;
  if (only === undefined) {
    return (
      <div data-slot="tool-card" data-kind="edit" className={card}>
        <p className={`${strip} ${caption}`}>
          {pending || tool.status === "running" ? text.timeline.loading : text.timeline.noOutput}
        </p>
      </div>
    );
  }
  if (view.files.length === 1 && only.patch !== "") {
    return (
      <div data-slot="tool-card" data-kind="edit" className={card}>
        {only.change === "added" ? (
          <p className={`${strip} min-h-0 pt-1.5 pb-0.5 text-ui-micro text-(--syntax-inserted)`}>
            {text.timeline.tools.created}
          </p>
        ) : null}
        <div className={diffShape}>
          <DiffView file={only} />
        </div>
      </div>
    );
  }
  return (
    <div data-slot="tool-card" data-kind="edit" className={card}>
      <ul className="m-0 flex list-none flex-col p-0">
        {view.files.map((file, index) => (
          <FileRow key={file.path} tool={tool} file={file} first={index === 0} />
        ))}
      </ul>
    </div>
  );
}
