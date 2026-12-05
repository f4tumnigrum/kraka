import { ChevronRight } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { type DiffFile, type ThreadRound, changeTotals } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { ChangeRow } from "./ChangeRow";
import { DiffBar } from "./DiffBar";
import { DiffStat } from "./DiffView";
import { useOpen } from "./open";
import { useTimelineScope } from "./timeline-context";

const FileRow = memo(function FileRow({
  id,
  file,
}: {
  readonly id: string;
  readonly file: DiffFile;
}) {
  const [open, toggle] = useOpen(`${id}:${file.path}`);
  return <ChangeRow file={file} open={open} onToggle={toggle} />;
});

export const ChangesCard = memo(function ChangesCard({ round }: { readonly round: ThreadRound }) {
  const text = useText();
  const { session } = useTimelineScope();
  const changes = round.changes;
  const [open, toggle] = useOpen(`changes:${round.id}`);
  const [files, setFiles] = useState<readonly DiffFile[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || files !== null) {
      return;
    }
    let current = true;
    session.changes({ kind: "round", roundId: round.id }).then(
      (found) => {
        if (current) {
          setFiles(found.files);
        }
      },
      () => {
        if (current) {
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [open, files, session, round.id]);
  if (changes === null) {
    return null;
  }
  const loaded = files === null ? null : changeTotals(files);
  const added = loaded?.added ?? changes.added;
  const removed = loaded?.removed ?? changes.removed;
  return (
    <section
      data-slot="changes"
      data-open={open ? "" : undefined}
      className="min-w-0 rounded-lg bg-foreground/[0.045] p-0.5"
    >
      <button
        type="button"
        aria-expanded={open}
        className="group/changes flex h-8 w-full min-w-0 items-center gap-2.5 rounded-md pr-2 pl-2.5 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={toggle}
      >
        <span className="min-w-0 truncate text-ui-label font-medium text-foreground/90">
          {changes.files === null
            ? text.timeline.viewChanges
            : text.timeline.changedFiles(changes.files)}
        </span>
        {added === null || removed === null || added + removed === 0 ? null : (
          <>
            <DiffStat added={added} removed={removed} />
            <DiffBar added={added} removed={removed} className="w-16 shrink-0" />
          </>
        )}
        <ChevronRight
          aria-hidden
          className={cn(
            "ml-auto size-3 shrink-0 stroke-[1.8] text-muted-foreground/60 transition-transform duration-150 group-hover/changes:text-foreground",
            open && "rotate-90",
          )}
        />
      </button>
      {!open ? null : files === null ? (
        <p className="px-2.5 pb-2 text-ui-caption text-muted-foreground">
          {failed ? text.timeline.diffUnavailable : text.timeline.loading}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {files.map((file) => (
            <FileRow key={file.path} id={round.id} file={file} />
          ))}
        </ul>
      )}
    </section>
  );
});
