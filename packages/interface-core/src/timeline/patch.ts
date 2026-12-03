export type PatchLine =
  | { readonly kind: "hunk"; readonly heading: string }
  | {
      readonly kind: "context" | "added" | "removed";
      readonly text: string;
      readonly old: number | null;
      readonly new: number | null;
    };

const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;
const unplaced = /^@@ @@ ?(.*)$/;

export function patchLines(patch: string): readonly PatchLine[] {
  const lines: PatchLine[] = [];
  let old = 0;
  let next = 0;
  let inside = false;
  let placed = true;
  const rows = patch.split("\n");
  if (rows.at(-1) === "") {
    rows.pop();
  }
  for (const row of rows) {
    const opened = hunk.exec(row);
    if (opened !== null) {
      old = Number(opened[1]);
      next = Number(opened[2]);
      inside = true;
      placed = true;
      lines.push({ kind: "hunk", heading: (opened[3] ?? "").trim() });
      continue;
    }
    const loose = unplaced.exec(row);
    if (loose !== null) {
      inside = true;
      placed = false;
      lines.push({ kind: "hunk", heading: (loose[1] ?? "").trim() });
      continue;
    }
    if (!inside || row.startsWith("\\")) {
      continue;
    }
    const text = row.slice(1);
    if (!placed) {
      lines.push({
        kind: row.startsWith("+") ? "added" : row.startsWith("-") ? "removed" : "context",
        text,
        old: null,
        new: null,
      });
      continue;
    }
    if (row.startsWith("+")) {
      lines.push({ kind: "added", text, old: null, new: next });
      next += 1;
    } else if (row.startsWith("-")) {
      lines.push({ kind: "removed", text, old, new: null });
      old += 1;
    } else {
      lines.push({ kind: "context", text, old, new: next });
      old += 1;
      next += 1;
    }
  }
  return lines;
}
