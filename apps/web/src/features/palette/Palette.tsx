import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import type { ReactNode, RefObject } from "react";
import { cn } from "../../lib/utils";

export function Palette({
  open,
  label,
  header,
  children,
  focus,
  returnFocus,
  onBack,
  onClose,
}: {
  readonly open: boolean;
  readonly label: string;
  readonly header: ReactNode;
  readonly children: ReactNode;
  readonly focus: RefObject<HTMLInputElement | null>;
  readonly returnFocus: boolean;
  readonly onBack: () => void;
  readonly onClose: () => void;
}) {
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        if (details.reason === "escape-key") {
          details.cancel();
          onBack();
          return;
        }
        onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          data-slot="palette-backdrop"
          className="fixed inset-0 z-50 bg-black/10 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 dark:bg-black/30"
        />
        <DialogPrimitive.Popup
          aria-label={label}
          data-slot="palette"
          initialFocus={focus}
          finalFocus={returnFocus}
          className={cn(
            "fixed top-[max(1rem,14vh)] left-1/2 z-50 flex max-h-[min(34rem,calc(100dvh-2rem))] w-[min(36rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-[calc(var(--radius)+4px)] bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.98] data-closed:animate-out data-closed:fade-out-0 forced-colors:border forced-colors:border-[CanvasText]",
          )}
        >
          <div className="flex min-h-8 shrink-0 items-center gap-2 pt-1.5 pr-1.5 pl-3">
            {header}
          </div>
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
