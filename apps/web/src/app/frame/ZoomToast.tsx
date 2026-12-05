import { useEffect, useState } from "react";
import { cn } from "../../lib/utils";
import type { Platform } from "../../platform/contract";

const linger = 900;
const fade = 150;

export function ZoomToast({ platform }: { readonly platform: Pick<Platform, "onZoom"> }) {
  const onZoom = platform.onZoom;
  const [zoom, setZoom] = useState<{ readonly percent: number; readonly tick: number } | null>(
    null,
  );
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (onZoom === undefined) {
      return;
    }
    return onZoom((percent) => {
      setZoom((current) => ({ percent, tick: (current?.tick ?? 0) + 1 }));
      setShown(true);
    });
  }, [onZoom]);

  useEffect(() => {
    if (zoom === null) {
      return;
    }
    const hide = setTimeout(() => {
      setShown(false);
    }, linger);
    const clear = setTimeout(() => {
      setZoom(null);
    }, linger + fade);
    return () => {
      clearTimeout(hide);
      clearTimeout(clear);
    };
  }, [zoom]);

  if (zoom === null) {
    return null;
  }
  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="zoom-toast"
      data-percent={zoom.percent}
      className={cn(
        "pointer-events-none fixed top-[calc(var(--titlebar-height)+0.75rem)] left-1/2 z-50 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background tabular-nums shadow-md select-none transition-opacity duration-150",
        shown ? "opacity-100" : "opacity-0",
      )}
    >
      {zoom.percent}%
    </div>
  );
}
