import { primaryButton } from "../repo/repo-chrome";

export function PaletteAction({
  label,
  reason,
  shortcut,
  onRun,
}: {
  readonly label: string;
  readonly reason: string | null;
  readonly shortcut: string;
  readonly onRun: () => void;
}) {
  return (
    <button
      type="button"
      className={primaryButton}
      disabled={reason !== null}
      title={reason ?? undefined}
      aria-keyshortcuts={reason === null ? shortcut : undefined}
      onClick={onRun}
    >
      {label}
    </button>
  );
}
