import type { ExecutorInstance, Language } from "@kraka/interface-core";
import { Boxes } from "lucide-react";
import { Switch } from "../../components/ui/switch";
import { Badge } from "../../design-system/Badge";
import { Section } from "../../design-system/controls";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { tokensLabel } from "../usage/usage-format";
import type { ExecutorEdit } from "./use-executor-edit";

export function ExecutorModels({
  instance,
  edit,
  language,
}: {
  readonly instance: ExecutorInstance;
  readonly edit: ExecutorEdit;
  readonly language: Language;
}) {
  const text = useText();
  const words = text.executors;
  const hidden = instance.detail.hiddenModels;
  const failure = edit.failed("models");
  if (instance.models.length === 0) return null;
  return (
    <Section icon={Boxes} title={words.models} data-section="models">
      {instance.models.map((model) => {
        const shown = !hidden.includes(model.id);
        return (
          <div
            key={model.id}
            data-slot="model-row"
            data-model={model.id}
            className="flex min-h-(--control-row) min-w-0 items-center gap-3 rounded-lg px-2.5 py-1.5"
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-ui-body transition-colors",
                shown ? "text-foreground/88" : "text-muted-foreground",
              )}
            >
              {model.name}
            </span>
            {model.contextWindowTokens === null ? null : (
              <span className="shrink-0 text-ui-caption text-muted-foreground tabular-nums">
                {words.context(tokensLabel(language, model.contextWindowTokens))}
              </span>
            )}
            {model.isDefault ? <Badge>{words.isDefault}</Badge> : null}
            {edit.allowed ? (
              <Switch
                size="sm"
                aria-label={words.shown(model.name)}
                checked={shown}
                disabled={model.isDefault && shown}
                onCheckedChange={(on) => {
                  void edit.apply("models", {
                    hiddenModels: on
                      ? hidden.filter((id) => id !== model.id)
                      : [...hidden, model.id],
                  });
                }}
              />
            ) : null}
          </div>
        );
      })}
      {failure === null ? null : (
        <p role="alert" className="px-2.5 pb-2 text-ui-micro text-destructive">
          {failure}
        </p>
      )}
    </Section>
  );
}
