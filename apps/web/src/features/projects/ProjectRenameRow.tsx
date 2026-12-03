import { displayNameProblem, type WorkProject } from "@kraka/interface-core";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";

export function ProjectRenameRow({
  project,
  folder,
  onSave,
  onCancel,
}: {
  readonly project: WorkProject;
  readonly folder: string;
  readonly onSave: (name: string | null) => void;
  readonly onCancel: () => void;
}) {
  const text = useText();
  const t = text.projects;
  const [value, setValue] = useState(project.name === folder ? "" : project.name);
  const problem = displayNameProblem(value.trim() === "" ? "" : value);
  const save = (): void => {
    if (problem !== null) return;
    const name = value.trim();
    onSave(name === "" ? null : name);
  };
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-1 py-0.5">
      <input
        ref={(field) => {
          field?.focus();
        }}
        type="text"
        value={value}
        placeholder={folder}
        aria-label={t.nameLabel}
        aria-invalid={problem !== null || undefined}
        spellCheck={false}
        className={cn(
          "h-6 w-full min-w-0 rounded-[calc(var(--radius)-2px)] bg-foreground/[0.06] px-1.5 text-ui-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring/60",
        )}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            save();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        onBlur={onCancel}
      />
      <span
        className={cn(
          "px-1.5 text-ui-micro",
          problem === null ? "text-muted-foreground" : "text-destructive",
        )}
      >
        {problem === null ? t.manage.renameHint : t.names[problem]}
      </span>
    </div>
  );
}
