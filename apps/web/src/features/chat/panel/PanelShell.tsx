import type { ReactNode } from "react";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { PanelResizer } from "../../repo/PanelResizer";
import { composerGlassIntensity } from "../composer/chrome";

export function PanelShell({
  label,
  slot,
  width,
  onWidth,
  onClose,
  children,
}: {
  readonly label: string;
  readonly slot: string;
  readonly width: number;
  readonly onWidth: (width: number) => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <LiquidGlass
      intensity={composerGlassIntensity}
      role="complementary"
      aria-label={label}
      data-slot={slot}
      className="mt-3 mr-3 mb-4 flex min-h-0 max-w-[calc(100%-1.5rem)] shrink-0 flex-col overflow-hidden rounded-xl shadow-none! @max-[58rem]/row:absolute @max-[58rem]/row:inset-y-0 @max-[58rem]/row:right-0 @max-[58rem]/row:z-20 @max-[58rem]/row:shadow-(--glass-shadow)! @max-[58rem]/row:[--glass-surface-bg:color-mix(in_oklab,var(--card)_94%,transparent)] @max-[58rem]/row:[--glass-surface-blur:16px]"
      style={{ width: `${String(width)}px` }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <PanelResizer width={width} onWidth={onWidth} />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">{children}</div>
    </LiquidGlass>
  );
}
