import { memo, useMemo } from "react";
import { type DiffFile, type PatchLine, patchLines } from "@kraka/interface-core";
import { languageOf } from "../../../shared/highlight/highlight";
import { CodeLine, useCodeRows } from "./CodeBlock";

const signs = { context: " ", added: "+", removed: "−" } as const;

type Row =
  | {
      readonly key: string;
      readonly kind: "hunk";
      readonly heading: string;
      readonly first: boolean;
    }
  | {
      readonly key: string;
      readonly kind: "context" | "added" | "removed";
      readonly text: string;
      readonly number: number | null;
      readonly at: number;
    };

function rowsOf(lines: readonly PatchLine[]): readonly Row[] {
  const rows: Row[] = [];
  let at = 0;
  let hunks = 0;
  for (const line of lines) {
    if (line.kind === "hunk") {
      hunks += 1;
      if (hunks > 1 || line.heading !== "") {
        rows.push({
          key: `hunk:${String(hunks)}`,
          kind: "hunk",
          heading: line.heading,
          first: hunks === 1,
        });
      }
      continue;
    }
    rows.push({
      key: `${line.kind}:${String(at)}`,
      kind: line.kind,
      text: line.text,
      number: line.new ?? line.old,
      at,
    });
    at += 1;
  }
  return rows;
}

export const DiffView = memo(function DiffView({ file }: { readonly file: DiffFile }) {
  const rows = useMemo(() => rowsOf(patchLines(file.patch)), [file.patch]);
  const texts = useMemo(
    () => rows.flatMap((row) => (row.kind === "hunk" ? [] : [row.text])),
    [rows],
  );
  const code = useMemo(() => texts.join("\n"), [texts]);
  const extension = file.path.slice(file.path.lastIndexOf(".") + 1);
  const tokens = useCodeRows(languageOf(extension) ?? "", code, texts, true);
  const digits = rows.reduce(
    (most, row) => (row.kind === "hunk" ? most : Math.max(most, String(row.number ?? 0).length)),
    1,
  );
  return (
    <div data-slot="diff" className="diff-view" style={{ ["--diff-digits" as string]: digits }}>
      <div className="diff-scroll">
        <div className="diff-lines">
          {rows.map((row) =>
            row.kind === "hunk" ? (
              <div key={row.key} className="diff-hunk" data-first={row.first ? "" : undefined}>
                {row.heading === "" ? "⋯" : row.heading}
              </div>
            ) : (
              <div key={row.key} className="diff-line" data-kind={row.kind}>
                <span className="diff-no" aria-hidden>
                  {row.number === null ? "" : String(row.number)}
                </span>
                <span className="diff-sign" aria-hidden>
                  {signs[row.kind]}
                </span>
                <CodeLine text={row.text} row={tokens(row.at)} />
              </div>
            ),
          )}
        </div>
      </div>
    </div>
  );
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
