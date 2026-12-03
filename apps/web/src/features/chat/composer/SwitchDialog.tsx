import { ArrowLeftRight } from "lucide-react";
import { type Language, type SwitchPreview, languageTags } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { SettingsDialog } from "../../../design-system/dialogs";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";

function tokens(language: Language, count: number): string {
  return new Intl.NumberFormat(languageTags[language], {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(count);
}

export function SwitchDialog({
  name,
  preview,
  failure,
  busy,
  language,
  onConfirm,
  onClose,
}: {
  readonly name: string;
  readonly preview: SwitchPreview | null;
  readonly failure: { readonly error: unknown } | null;
  readonly busy: boolean;
  readonly language: Language;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const text = useText();
  const t = text.switching;
  const refused = preview?.kind === "reject";
  const facts =
    preview === null || refused
      ? []
      : [
          preview.kind === "createWithHandoff" ? t.carried(preview.carried) : null,
          preview.kind === "reuseSession" || preview.kind === "resumeSession" ? t.resume : null,
          preview.coverage === "partial" && preview.omitted !== null && preview.omitted > 0
            ? t.partial(preview.omitted)
            : null,
          preview.coverage === "unknown" ? t.unknown : null,
          preview.historyTokens !== null && preview.windowTokens !== null
            ? t.window(
                tokens(language, preview.historyTokens),
                tokens(language, preview.windowTokens),
              )
            : null,
          preview.effectiveAt === "nextTurn" ? t.nextTurn : null,
        ].filter((line) => line !== null);
  return (
    <SettingsDialog
      open
      icon={ArrowLeftRight}
      title={t.title(name)}
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose();
        }
      }}
      actions={
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {text.list.cancel}
          </Button>
          <Button
            size="sm"
            disabled={busy || preview === null || refused || failure !== null}
            onClick={onConfirm}
          >
            {t.confirm}
          </Button>
        </>
      }
    >
      <div
        className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-(--sheet) p-3 text-ui-label"
        data-testid="switch-preview"
      >
        {failure !== null ? (
          <p role="alert" className="text-destructive">
            {explain(text, language, failure.error)}
          </p>
        ) : preview === null ? (
          <p role="status" className="text-muted-foreground">
            {t.preparing}
          </p>
        ) : refused ? (
          <p role="alert" className="text-destructive">
            {t.refusals[preview.refusal ?? "invalidState"]}
          </p>
        ) : (
          facts.map((line, index) => (
            <p key={line} className={index === 0 ? "text-foreground" : "text-muted-foreground"}>
              {line}
            </p>
          ))
        )}
      </div>
    </SettingsDialog>
  );
}
