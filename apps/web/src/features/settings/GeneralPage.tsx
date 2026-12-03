import { BatteryCharging, Bell, Languages } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { chime, wakeChime } from "../../platform/chime";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { useReadable } from "../../hooks/use-readable";
import type { Platform } from "../../platform/contract";
import {
  type Behavior,
  type LanguageChoice,
  type LanguageState,
  type NotifyMode,
  type Text,
  clocks,
  defaultBehavior,
  hourCycle,
  languageChoices,
  languageNames,
  languageTags,
  notifyModes,
  shows,
  sounds,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { QuitRow } from "./QuitRow";
import { SettingsHeader } from "./SettingsHeader";
import {
  ChoiceSelect,
  ControlRow,
  Section,
  Segmented,
  type SelectOption,
} from "../../design-system/controls";

export type GeneralSettingsHost = Pick<
  Platform,
  | "kind"
  | "language"
  | "setLanguage"
  | "behavior"
  | "setBehavior"
  | "notesBlocked"
  | "openNoteSettings"
  | "allowNotes"
  | "notify"
  | "quit"
>;
const sample = new Date(2026, 0, 1, 15, 5).getTime();

function languageOption(
  choice: LanguageChoice,
  state: LanguageState,
  text: Text,
): SelectOption<LanguageChoice> {
  if (choice === "system") {
    return { value: choice, label: text.general.language.system(languageNames[state.system]) };
  }
  return { value: choice, label: languageNames[choice], lang: choice };
}

export function GeneralPage({ platform }: { readonly platform: GeneralSettingsHost }) {
  const text = useText();
  const g = text.general;
  const t = g.language;
  const state = useReadable(platform.language);
  const behavior = useReadable(platform.behavior);
  const blocked = useReadable(platform.notesBlocked) && shows(behavior.notify);
  const openNoteSettings = platform.openNoteSettings;
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<"denied" | "unsupported" | null>(null);
  const notifyRequest = useRef(0);
  useEffect(() => {
    return () => {
      notifyRequest.current += 1;
    };
  }, []);
  const hint =
    state.choice === "system"
      ? t.followsSystem[platform.kind]
      : platform.kind === "desktop" && state.language !== state.system
        ? t.systemDrawn
        : t.applies;

  const saving = (work: Promise<void>): void => {
    setFailed(false);
    work.catch(() => {
      setFailed(true);
    });
  };
  const save = (patch: Partial<Behavior>): void => {
    saving(platform.setBehavior({ ...platform.behavior.get(), ...patch }));
  };
  const chooseLanguage = (choice: LanguageChoice): void => {
    saving(platform.setLanguage(choice));
  };
  const chooseNotify = async (mode: NotifyMode): Promise<void> => {
    const request = ++notifyRequest.current;
    setProblem(null);
    setFailed(false);
    if (sounds(mode)) {
      wakeChime();
    }
    if (shows(mode)) {
      try {
        const access = await platform.allowNotes();
        if (request !== notifyRequest.current) {
          return;
        }
        if (access !== "granted") {
          setProblem(access);
          return;
        }
      } catch {
        if (request === notifyRequest.current) {
          setFailed(true);
        }
        return;
      }
    }
    save({ notify: mode });
  };
  const tryIt = (): void => {
    if (sounds(behavior.notify)) {
      chime();
    }
    if (shows(behavior.notify)) {
      platform.notify({ title: text.app, body: g.notify.testBody }, () => undefined);
    }
  };

  const example = new Intl.DateTimeFormat(languageTags[state.language], {
    timeStyle: "short",
    ...hourCycle(behavior.clock),
  }).format(sample);

  return (
    <>
      <SettingsHeader
        title={text.settings.general}
        description={g.description}
        saveFailed={failed}
      />
      <Section icon={Languages} title={g.region.title} data-setting="general.region">
        <ControlRow
          anchor="general.language"
          title={t.choice}
          description={hint}
          restore={
            state.choice === "system"
              ? null
              : () => {
                  chooseLanguage("system");
                }
          }
          control={
            <ChoiceSelect
              label={t.choice}
              value={state.choice}
              options={languageChoices.map((choice) => languageOption(choice, state, text))}
              onValueChange={chooseLanguage}
            />
          }
        />
        <ControlRow
          anchor="general.clock"
          title={g.clock.title}
          description={g.clock.example(example)}
          restore={
            behavior.clock === defaultBehavior.clock
              ? null
              : () => {
                  save({ clock: defaultBehavior.clock });
                }
          }
          control={
            <Segmented
              label={g.clock.title}
              value={behavior.clock}
              options={clocks.map((clock) => ({ value: clock, label: g.clock.choices[clock] }))}
              onValueChange={(clock) => {
                save({ clock });
              }}
            />
          }
        />
      </Section>
      <Section icon={Bell} title={g.notify.title} data-setting="general.notify">
        <ControlRow
          anchor="general.alerts"
          title={g.notify.choice}
          description={
            problem !== null ? (
              <span role="status" className="text-destructive">
                {g.notify[problem]}
              </span>
            ) : blocked ? (
              <>
                <span role="status" className="block text-destructive">
                  {g.notify.blocked}
                </span>
                {openNoteSettings === null ? null : (
                  <button
                    type="button"
                    className="mt-0.5 rounded-sm font-medium text-foreground/80 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={openNoteSettings}
                  >
                    {g.notify.openSettings}
                  </button>
                )}
              </>
            ) : (
              g.notify.hint
            )
          }
          restore={
            behavior.notify === defaultBehavior.notify
              ? null
              : () => {
                  void chooseNotify(defaultBehavior.notify);
                }
          }
          control={
            <>
              {behavior.notify === "off" ? null : (
                <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={tryIt}>
                  {g.notify.test}
                </Button>
              )}
              <ChoiceSelect
                label={g.notify.choice}
                value={behavior.notify}
                options={notifyModes.map((mode) => ({ value: mode, label: g.notify.modes[mode] }))}
                onValueChange={(mode) => {
                  void chooseNotify(mode);
                }}
              />
            </>
          }
        />
      </Section>
      {platform.kind === "desktop" ? (
        <Section icon={BatteryCharging} title={g.power.title} data-setting="general.power">
          {platform.quit === undefined || platform.quit === null ? null : (
            <QuitRow quit={platform.quit} />
          )}
          <ControlRow
            anchor="general.keepAwake"
            title={g.power.keepAwake}
            description={g.power.keepAwakeHint}
            restore={
              behavior.keepAwake === defaultBehavior.keepAwake
                ? null
                : () => {
                    save({ keepAwake: defaultBehavior.keepAwake });
                  }
            }
            control={
              <Switch
                size="sm"
                checked={behavior.keepAwake}
                aria-label={g.power.keepAwake}
                onCheckedChange={(keepAwake) => {
                  save({ keepAwake });
                }}
              />
            }
          />
        </Section>
      ) : null}
    </>
  );
}
