import { encodeQr, qrPath } from "@kraka/interface-core";
import { useMemo } from "react";

export function QrMark({ value, label }: { readonly value: string; readonly label: string }) {
  const code = useMemo(() => encodeQr(value), [value]);
  const quiet = 2;
  const span = code.size + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      data-slot="invite-qr"
      viewBox={`0 0 ${String(span)} ${String(span)}`}
      shapeRendering="crispEdges"
      className="size-36 shrink-0 text-foreground"
    >
      <path d={qrPath(code, quiet)} fill="currentColor" />
    </svg>
  );
}
