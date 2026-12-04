import { useContext, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { SettingsScope } from "./settings-scope";

export function SettingsHeader({
  title,
  note,
  saveFailed,
  action,
}: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly saveFailed?: boolean;
  readonly action?: ReactNode;
}) {
  const text = useText();
  const scope = useContext(SettingsScope);
  const shown = scope !== null || note !== undefined || saveFailed === true || action !== undefined;
  return (
    <header
      className={cn(
        shown ? "mb-1 flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2 px-1" : "contents",
      )}
    >
      <h1 className="sr-only">{title}</h1>
      <div className={cn(shown ? "flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5" : "contents")}>
        {scope}
        {note && <p className="text-ui-caption text-muted-foreground">{note}</p>}
        {saveFailed !== undefined && (
          <p role="status" className="text-ui-caption text-destructive empty:hidden">
            {saveFailed ? text.settings.saveError : ""}
          </p>
        )}
      </div>
      {action}
    </header>
  );
}
