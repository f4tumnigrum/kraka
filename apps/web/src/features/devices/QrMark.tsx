import { encodeQr, qrPath } from "@kraka/interface-core";
import { useMemo } from "react";
import { cn } from "../../lib/utils";

export function QrMark({
  value,
  label,
  className,
}: {
  readonly value: string;
  readonly label: string;
  readonly className?: string;
}) {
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
      className={cn("size-36 shrink-0 text-foreground", className)}
    >
      <path d={qrPath(code, quiet)} fill="currentColor" />
    </svg>
  );
}
