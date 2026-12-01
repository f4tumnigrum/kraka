import type { ReactNode } from "react";
import { useText } from "../../shared/i18n/text";

export function SettingsHeader({
  title,
  description,
  note,
  saveFailed,
  action,
}: {
  readonly title: string;
  readonly description?: string;
  readonly note?: string | undefined;
  readonly saveFailed?: boolean;
  readonly action?: ReactNode;
}) {
  const text = useText();
  return (
    <header className="mb-2 flex flex-wrap items-start gap-x-4 gap-y-2 px-1">
      <div className="min-w-0 flex-[1_1_14rem]">
        <h1 className="text-heading">{title}</h1>
        {description && <p className="mt-0.5 text-ui-body text-muted-foreground">{description}</p>}
        {note && <p className="mt-0.5 text-ui-caption text-muted-foreground">{note}</p>}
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
