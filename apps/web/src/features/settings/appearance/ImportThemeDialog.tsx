import { ExternalLink, Import } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../components/ui/dialog";
import { newId } from "../../../lib/id";
import { cn } from "../../../lib/utils";
import {
  type SavedTheme,
  importStyles,
  maxSavedThemes,
  maxThemeName,
  themeName,
  tweakcnEditor,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { CodeField, ControlRow, TextField } from "../../../design-system/controls";
import { Swatches, ThemePreview } from "./previews";

function listed(names: readonly string[]): string {
  return names.length > 6 ? `${names.slice(0, 6).join(", ")}, …` : names.join(", ");
}

const card =
  "min-w-0 rounded-xl bg-popover [box-shadow:var(--sheet-shadow)] dark:bg-foreground/[0.06] forced-colors:border forced-colors:border-[CanvasText]";
const action = "h-8 px-3.5 text-ui-body";

const placeholder =
  ":root {\n  --background: oklch(1 0 0);\n}\n\n.dark {\n  --background: oklch(0.145 0 0);\n}";

export function ImportThemeDialog({
  open,
  full,
  onOpenChange,
  onOpenLink,
  onImport,
}: {
  readonly open: boolean;
  readonly full: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenLink: (url: string) => void;
  readonly onImport: (theme: SavedTheme) => void;
}) {
  const t = useText().look.theme.importing;
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const codeId = useId();
  const parsed = useMemo(() => importStyles(code), [code]);
  const suggested = themeName(parsed?.name) ?? t.defaultName;
  const invalid = code.trim() !== "" && parsed === null;
  const close = (next: boolean): void => {
    if (!next) {
      setCode("");
      setName("");
    }
    onOpenChange(next);
  };
  const notes: { readonly text: string; readonly error: boolean }[] = [];
  if (full) {
    notes.push({ text: t.full(maxSavedThemes), error: true });
  }
  if (invalid) {
    notes.push({ text: t.invalid, error: true });
  }
  if (parsed !== null && !parsed.dark) {
    notes.push({ text: t.noDark, error: false });
  }
  if (parsed !== null && parsed.invalid.length > 0) {
    notes.push({ text: t.unusable(listed(parsed.invalid)), error: false });
  }
  if (parsed !== null && parsed.ignored.length > 0) {
    notes.push({ text: t.ignored(listed(parsed.ignored)), error: false });
  }
  const save = (): void => {
    if (parsed === null || full) {
      return;
    }
    onImport({ id: newId(), name: themeName(name) ?? suggested, styles: parsed.styles });
    close(false);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        showCloseButton={false}
        className="gap-0 rounded-3xl bg-popover p-3 text-foreground shadow-xl ring-1 ring-foreground/10 sm:max-w-lg forced-colors:border forced-colors:border-[CanvasText]"
      >
        <div className="flex min-w-0 items-start gap-3 px-1.5 pt-1.5 pb-3.5">
          <span
            className="grid size-10 flex-none place-items-center rounded-lg bg-foreground text-background"
            aria-hidden
          >
            <Import className="size-[18px]" />
          </span>
          <div className="min-w-0 flex-1 self-center">
            <DialogTitle className="text-heading-small text-foreground">{t.title}</DialogTitle>
            <DialogDescription className="mt-0.5 text-ui-label text-pretty text-muted-foreground [overflow-wrap:anywhere]">
              {t.description}
            </DialogDescription>
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label={t.open}
            title={t.open}
            className="flex-none shadow-xs"
            onClick={() => {
              onOpenLink(tweakcnEditor);
            }}
          >
            <ExternalLink />
          </Button>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl bg-foreground/[0.04] p-1.5">
          <label
            htmlFor={codeId}
            className="px-2 pt-1.5 pb-1 text-ui-body font-semibold text-foreground/90"
          >
            {t.code}
          </label>
          <div className={card}>
            <CodeField
              id={codeId}
              value={code}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              placeholder={placeholder}
              aria-invalid={invalid ? true : undefined}
              className="h-44 rounded-[inherit] bg-transparent px-3 py-2.5 dark:bg-transparent"
              onChange={(event) => {
                setCode(event.target.value);
              }}
            />
          </div>
          <div className={cn(card, "flex flex-col py-0.5")}>
            <ControlRow
              title={t.name}
              control={
                <TextField
                  value={name}
                  maxLength={maxThemeName}
                  aria-label={t.name}
                  placeholder={suggested}
                  className="w-[min(15rem,42vw)]"
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              }
            />
            <ControlRow
              title={t.preview}
              control={
                <>
                  {parsed === null ? null : <Swatches styles={parsed.styles} />}
                  <span
                    className="flex h-10 w-16 flex-none overflow-hidden rounded-md bg-foreground/5 p-0.5 ring-1 ring-foreground/8"
                    data-testid="import-preview"
                    aria-hidden
                  >
                    {parsed === null ? null : <ThemePreview styles={parsed.styles} />}
                  </span>
                </>
              }
            />
          </div>
        </div>
        <div className="flex min-w-0 items-end gap-4 px-1.5 pt-3 pb-0.5">
          <ul role="status" className="flex min-w-0 flex-1 flex-col gap-0.5 self-center">
            {notes.map((note) => (
              <li
                key={note.text}
                className={cn(
                  "text-ui-caption [overflow-wrap:anywhere]",
                  note.error ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {note.text}
              </li>
            ))}
          </ul>
          <div className="flex flex-none items-center gap-2">
            <Button
              variant="outline"
              className={cn(action, "shadow-xs")}
              onClick={() => {
                close(false);
              }}
            >
              {t.cancel}
            </Button>
            <Button className={action} disabled={parsed === null || full} onClick={save}>
              <Import data-icon="inline-start" />
              {t.save}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
