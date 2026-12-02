import { memo } from "react";
import type { DiffFile } from "@kraka/interface-core";
import { CodeBlock } from "./CodeBlock";

export const DiffView = memo(function DiffView({ file }: { readonly file: DiffFile }) {
  return <CodeBlock lang="diff" title={file.path} code={file.patch} live={false} />;
});

export function DiffStat({ added, removed }: { readonly added: number; readonly removed: number }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 font-mono text-code tabular-nums">
      {added > 0 ? <span className="text-(--syntax-inserted)">{`+${String(added)}`}</span> : null}
      {removed > 0 ? (
        <span className="text-(--syntax-deleted)">{`−${String(removed)}`}</span>
      ) : null}
    </span>
  );
}
