import type { ReactNode } from "react";

export function PaletteFrame({
  input,
  note,
  body,
  footer,
}: {
  readonly input: ReactNode;
  readonly note: ReactNode;
  readonly body: ReactNode;
  readonly footer: ReactNode;
}) {
  return (
    <>
      <div className="shrink-0 px-3 pt-0.5">{input}</div>
      <div className="shrink-0 px-3 pt-0.5">{note}</div>
      <div className="flex min-h-0 flex-1 flex-col px-1.5 pt-0.5">{body}</div>
      <div className="flex min-h-10 shrink-0 items-center gap-2 py-1.5 pr-1.5 pl-3">{footer}</div>
    </>
  );
}
