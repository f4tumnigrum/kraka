import { useRef } from "react";
import { clampPanel, panelBounds, panelKey } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";

function roomOf(handle: HTMLElement): number {
  return (
    handle.closest<HTMLElement>('[data-slot="conversation-row"]')?.clientWidth ??
    Number.POSITIVE_INFINITY
  );
}

export function PanelResizer({
  width,
  onWidth,
}: {
  readonly width: number;
  readonly onWidth: (width: number) => void;
}) {
  const text = useText();
  const drag = useRef<{ readonly x: number; readonly width: number } | null>(null);
  const end = (): void => {
    drag.current = null;
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={text.repo.resizePanel}
      aria-valuemin={panelBounds.min}
      aria-valuemax={panelBounds.max}
      aria-valuenow={width}
      tabIndex={0}
      data-slot="panel-resizer"
      className="group absolute inset-y-0 left-0 z-20 w-2 cursor-col-resize touch-none outline-none select-none"
      onKeyDown={(event) => {
        const next = panelKey(event.key, width, event.shiftKey, roomOf(event.currentTarget));
        if (next !== null) {
          event.preventDefault();
          onWidth(next);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          x: event.clientX,
          width: event.currentTarget.parentElement?.clientWidth ?? width,
        };
      }}
      onPointerMove={(event) => {
        if (drag.current !== null) {
          onWidth(
            clampPanel(
              drag.current.width + drag.current.x - event.clientX,
              roomOf(event.currentTarget),
            ),
          );
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => {
        onWidth(panelBounds.initial);
      }}
    >
      <span className="absolute inset-y-3 left-0.5 w-0.5 rounded-sm transition-colors duration-150 group-hover:bg-foreground/15 group-hover:delay-150 group-focus-visible:bg-ring group-active:bg-highlight group-active:delay-0" />
    </div>
  );
}
