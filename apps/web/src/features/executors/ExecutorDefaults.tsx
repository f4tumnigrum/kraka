import {
  type ExecutorInstance,
  type OptionValue,
  type PermissionMode,
  modeChoices,
  permissionModes,
} from "@kraka/interface-core";
import { MessageSquarePlus } from "lucide-react";
import { ChoiceSelect, ControlRow, Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import type { ExecutorEdit } from "./use-executor-edit";

const auto = "~auto";

export function ExecutorDefaults({
  instance,
  edit,
}: {
  readonly instance: ExecutorInstance;
  readonly edit: ExecutorEdit;
}) {
  const text = useText();
  const words = text.executors;
  const { detail } = instance;
  const offered = instance.models.filter(
    (model) => model.unavailable === null && !detail.hiddenModels.includes(model.id),
  );
  const chosen = detail.defaultModel;
  const model = offered.find((held) => held.id === chosen?.id) ?? null;
  const options = chosen?.options ?? {};
  const modes = (list: readonly PermissionMode[]) =>
    list.map((mode) => ({ value: mode, label: text.composer.modeNames[mode] }));
  const failure = edit.failed("defaults");
  return (
    <Section icon={MessageSquarePlus} title={words.defaults} data-section="defaults">
      {offered.length === 0 ? null : (
        <ControlRow
          title={words.defaultModel}
          control={
            <ChoiceSelect
              label={words.defaultModel}
              disabled={!edit.allowed}
              value={model?.id ?? auto}
              options={[
                { value: auto, label: words.defaultAuto },
                ...offered.map((held) => ({ value: held.id, label: held.name })),
              ]}
              onValueChange={(id) => {
                void edit.apply("defaults", {
                  defaultModel: id === auto ? null : { id, options: {} },
                });
              }}
            />
          }
        />
      )}
      {model === null
        ? null
        : model.options
            .filter((option) => option.kind === "enum" && option.values.length > 0)
            .map((option) => {
              const held = options[option.key];
              return (
                <ControlRow
                  key={option.key}
                  title={text.composer.optionName(option.key)}
                  control={
                    <ChoiceSelect
                      label={text.composer.optionName(option.key)}
                      disabled={!edit.allowed}
                      value={typeof held === "string" && option.values.includes(held) ? held : auto}
                      options={[
                        { value: auto, label: text.composer.effortDefault },
                        ...option.values.map((value) => ({
                          value,
                          label: text.composer.effortName(value),
                        })),
                      ]}
                      onValueChange={(value) => {
                        const next: Record<string, OptionValue> = { ...options };
                        if (value === auto) delete next[option.key];
                        else next[option.key] = value;
                        void edit.apply("defaults", {
                          defaultModel: { id: model.id, options: next },
                        });
                      }}
                    />
                  }
                />
              );
            })}
      <ControlRow
        title={words.ceiling}
        control={
          <ChoiceSelect
            label={words.ceiling}
            disabled={!edit.allowed}
            value={instance.ceiling}
            options={modes(permissionModes)}
            onValueChange={(ceiling) => {
              void edit.apply("defaults", { ceiling });
            }}
          />
        }
      />
      <ControlRow
        title={words.startMode}
        control={
          <ChoiceSelect
            label={words.startMode}
            disabled={!edit.allowed}
            value={instance.mode}
            options={modes(modeChoices(instance.ceiling))}
            onValueChange={(mode) => {
              void edit.apply("defaults", { mode });
            }}
          />
        }
      />
      {failure === null ? null : (
        <p role="alert" className="px-2.5 pb-2 text-ui-micro text-destructive">
          {failure}
        </p>
      )}
    </Section>
  );
}
