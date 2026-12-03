import { useId } from "react";
import { cn } from "../../lib/utils";
import { primaryButton } from "../repo/repo-chrome";

export function PaletteAction({
  label,
  reason,
  shortcut,
  hint,
  target,
  onRun,
}: {
  readonly hint?: string;
  readonly target?: string;
  readonly label: string;
  readonly reason: string | null;
  readonly shortcut: string;
  readonly onRun: () => void;
}) {
  const targetId = useId();
  const described = reason === null && target !== undefined;
  return (
    <>
      <button
        type="button"
        className={cn(primaryButton, "max-w-[min(16rem,40vw)]")}
        disabled={reason !== null}
        title={reason ?? undefined}
        aria-keyshortcuts={reason === null ? shortcut : undefined}
        aria-describedby={described ? targetId : undefined}
        onClick={onRun}
      >
        <span className="min-w-0 truncate">{label}</span>
        {hint === undefined ? null : (
          <kbd aria-hidden className="shrink-0 pl-1.5 font-mono text-kbd opacity-55">
            {hint}
          </kbd>
        )}
      </button>
      {described ? (
        <span id={targetId} hidden>
          {target}
        </span>
      ) : null}
    </>
  );
}
