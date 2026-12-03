import type { ExecutorInstance, Language } from "@kraka/interface-core";
import { Boxes } from "lucide-react";
import { Switch } from "../../components/ui/switch";
import { ControlRow, Section } from "../../design-system/controls";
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
  const { models, detail } = instance;
  const hidden = detail.hiddenModels;
  if (models.length === 0) return null;
  const standing = detail.defaultModel?.id ?? models.find((model) => model.isDefault)?.id ?? null;
  const failure = edit.failed("models");
  return (
    <Section icon={Boxes} title={words.models} data-section="models">
      {models.map((model) => {
        const shown = !hidden.includes(model.id);
        const lead = model.id === standing;
        const facts = [
          lead ? words.isDefault : null,
          model.contextWindowTokens === null
            ? null
            : words.context(tokensLabel(language, model.contextWindowTokens)),
        ].filter((fact) => fact !== null);
        return (
          <ControlRow
            key={model.id}
            title={model.name}
            muted={!shown}
            {...(facts.length === 0 ? {} : { description: facts.join(" · ") })}
            control={
              edit.allowed ? (
                <Switch
                  aria-label={words.shown(model.name)}
                  checked={shown}
                  disabled={lead && shown}
                  onCheckedChange={(on) => {
                    void edit.apply("models", {
                      hiddenModels: on
                        ? hidden.filter((id) => id !== model.id)
                        : [...hidden, model.id],
                    });
                  }}
                />
              ) : (
                <span />
              )
            }
          />
        );
      })}
      {failure === null ? null : (
        <p role="alert" className="px-2.5 pb-2 text-ui-caption text-destructive">
          {failure}
        </p>
      )}
    </Section>
  );
}
