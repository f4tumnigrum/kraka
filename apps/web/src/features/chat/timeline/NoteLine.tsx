import { memo } from "react";
import type { ThreadNote } from "@kraka/interface-core";

export const NoteLine = memo(function NoteLine({ note }: { readonly note: ThreadNote }) {
  return (
    <p
      data-slot="note"
      className="min-w-0 text-ui-caption text-muted-foreground [overflow-wrap:anywhere]"
    >
      {note.text}
    </p>
  );
});
