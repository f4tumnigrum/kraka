import { RotateCcw, Type } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { cn } from "../../../lib/utils";
import {
  type AppearancePatch,
  type FontId,
  type Os,
  type Preferences,
  type Role,
  type RoleMetrics,
  type Theme,
  type Weight,
  codeFonts,
  contentFonts,
  defaultPreferences,
  densities,
  fontSources,
  fontStack,
  namedFamily,
  presetIds,
  presets,
  ranges,
  resolveTypography,
  roles,
  themeFor,
  typeRoles,
  uiFonts,
  weights,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import {
  ChoiceSelect,
  ControlRow,
  Disclosure,
  RangeControl,
  Section,
  Segmented,
  well,
  type SelectOption,
} from "../../../design-system/controls";

const pixels = (value: number): string => `${String(value)}px`;
const percent = (value: number): string => `${String(Math.round(value * 100))}%`;

function fontOptions<T extends FontId>(
  ids: readonly T[],
  names: Readonly<Record<FontId, string>>,
  theme: Theme,
): SelectOption<T>[] {
  return ids.map((id) => ({
    value: id,
    label: names[id],
    style: { fontFamily: fontStack(id, theme) },
  }));
}

interface Editing {
  readonly preview: (patch: AppearancePatch | null) => void;
  readonly commit: (patch: AppearancePatch) => void;
}

function Specimen({ preferences }: { readonly preferences: Preferences }) {
  const t = useText().look.typography;
  const type = resolveTypography(preferences);
  const glyph = Math.round(type.roles.uiTitle.size * (26 / 14) * 100) / 100;
  return (
    <div className={cn(well, "flex min-w-0 items-stretch gap-3 p-2.5")}>
      <div className="flex min-h-16 w-[4.5rem] flex-none flex-col items-center justify-center gap-1 rounded-md bg-(--control) forced-colors:border forced-colors:border-[CanvasText]">
        <span
          className="font-sans text-foreground/88"
          style={{ fontSize: `${String(glyph)}px`, lineHeight: 1 }}
        >
          Ag
        </span>
        <small className="text-ui-micro text-muted-foreground tabular-nums">
          {percent(preferences.typography.scale)}
        </small>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <p className="font-reading text-content-body text-foreground/85 [overflow-wrap:anywhere]">
          {t.sample}
        </p>
        <code className="mt-2 block min-w-0 truncate rounded-sm bg-(--control) px-2 py-1 font-mono text-code text-muted-foreground">
          {t.code}
        </code>
      </div>
    </div>
  );
}

function RoleEditor({
  preferences,
  preview,
  commit,
}: { readonly preferences: Preferences } & Editing) {
  const t = useText().look.typography;
  const [role, setRole] = useState<Role>("uiBody");
  const typography = preferences.typography;
  const override = typography.roles[role];
  const defaults = typeRoles[role].metrics;
  const metrics: RoleMetrics = { ...defaults, ...override };
  const scale = typography.scale;
  const family = resolveTypography(preferences).stacks[typeRoles[role].family];
  const change = (patch: Partial<RoleMetrics>): AppearancePatch => ({
    typography: { roles: { [role]: patch } },
  });
  return (
    <Disclosure title={t.advanced}>
      <div className="flex min-h-(--control-row) min-w-0 items-center justify-between gap-3 px-2.5 py-1.5">
        <ChoiceSelect
          label={t.role}
          value={role}
          className="w-[min(15rem,42vw)]"
          options={roles.map((name) => ({ value: name, label: t.roles[name] }))}
          onValueChange={setRole}
        />
        {override === undefined ? null : (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              commit({ typography: { roles: { [role]: null } } });
            }}
          >
            <RotateCcw data-icon="inline-start" />
            {t.resetRole}
          </Button>
        )}
      </div>
      <div className="mx-1.5 my-1 grid min-h-28 min-w-0 grid-rows-[minmax(3rem,1fr)_auto] place-items-center gap-2 overflow-hidden rounded-md bg-(--control) p-3 text-center">
        <span
          className="max-w-full text-foreground/90 [overflow-wrap:anywhere]"
          style={{
            fontFamily: family,
            fontSize: `${String(metrics.size * scale)}px`,
            lineHeight: `${String(metrics.lineHeight * scale)}px`,
            fontWeight: metrics.weight,
          }}
        >
          {t.roles[role]}
        </span>
        <small className="text-ui-micro text-muted-foreground tabular-nums">
          {`${pixels(metrics.size)} / ${pixels(metrics.lineHeight)} / ${String(metrics.weight)}`}
        </small>
      </div>
      <ControlRow
        restore={
          metrics.size === defaults.size
            ? null
            : () => {
                commit(change({ size: defaults.size }));
              }
        }
        title={t.size}
        control={
          <RangeControl
            key={`${role}-size`}
            value={metrics.size}
            range={ranges.size}
            label={t.size}
            format={pixels}
            onPreview={(size) => {
              preview(change({ size }));
            }}
            onCommit={(size) => {
              commit(change({ size }));
            }}
          />
        }
      />
      <ControlRow
        restore={
          metrics.lineHeight === defaults.lineHeight
            ? null
            : () => {
                commit(change({ lineHeight: defaults.lineHeight }));
              }
        }
        title={t.lineHeight}
        control={
          <RangeControl
            key={`${role}-line-height`}
            value={metrics.lineHeight}
            range={ranges.lineHeight}
            label={t.lineHeight}
            format={pixels}
            onPreview={(lineHeight) => {
              preview(change({ lineHeight }));
            }}
            onCommit={(lineHeight) => {
              commit(change({ lineHeight }));
            }}
          />
        }
      />
      <ControlRow
        restore={
          metrics.weight === defaults.weight
            ? null
            : () => {
                commit(change({ weight: defaults.weight }));
              }
        }
        title={t.weight}
        control={
          <Segmented<`${Weight}`>
            label={t.weight}
            value={String(metrics.weight) as `${Weight}`}
            options={weights.map((weight) => ({
              value: String(weight) as `${Weight}`,
              label: t.weights[weight],
            }))}
            onValueChange={(weight) => {
              commit(change({ weight: Number(weight) as Weight }));
            }}
          />
        }
      />
    </Disclosure>
  );
}

export function TypographySection({
  preferences,
  os,
  preview,
  commit,
}: { readonly preferences: Preferences; readonly os: Os } & Editing) {
  const text = useText();
  const t = text.look.typography;
  const typography = preferences.typography;
  const source = typography.source;
  const theme = themeFor(preferences);
  const stacks = resolveTypography(preferences).stacks;
  const sans = namedFamily(stacks.ui);
  const mono = namedFamily(stacks.code);
  const initial = defaultPreferences.typography;
  const restoring = (changed: boolean, patch: AppearancePatch): (() => void) | null =>
    changed
      ? () => {
          commit(patch);
        }
      : null;
  const sourceHint =
    source === "theme" && (sans !== null || mono !== null)
      ? t.themeFonts(sans ?? text.fonts.system, mono ?? text.fonts["system-mono"])
      : t.sourceHint;
  return (
    <Section icon={Type} title={t.title} data-setting="look.typography">
      <Specimen preferences={preferences} />
      <ControlRow
        anchor="look.fontSource"
        restore={restoring(source !== initial.source, { typography: { source: initial.source } })}
        title={t.source}
        description={sourceHint}
        control={
          <Segmented
            label={t.source}
            value={source}
            options={fontSources.map((value) => ({ value, label: t.sources[value] }))}
            onValueChange={(next) => {
              const effective = resolveTypography(preferences);
              commit({
                typography:
                  next === "custom" && source !== "custom"
                    ? { source: next, fonts: effective.fonts }
                    : next === "preset" && source === "theme"
                      ? { source: next, preset: effective.preset }
                      : { source: next },
              });
            }}
          />
        }
      />
      {source === "preset" ? (
        <ControlRow
          anchor="look.preset"
          restore={restoring(typography.preset !== initial.preset, {
            typography: { preset: initial.preset },
          })}
          title={t.preset}
          description={t.presetHints[typography.preset]}
          control={
            <ChoiceSelect
              label={t.preset}
              value={typography.preset}
              options={presetIds.map((id) => ({
                value: id,
                label: text.presets[id],
                style: { fontFamily: fontStack(presets[id].fonts.content, theme) },
              }))}
              onValueChange={(preset) => {
                commit({ typography: { preset } });
              }}
            />
          }
        />
      ) : null}
      <ControlRow
        anchor="look.density"
        restore={restoring(preferences.density !== defaultPreferences.density, {
          density: defaultPreferences.density,
        })}
        title={t.density}
        description={t.densityHint}
        control={
          <Segmented
            label={t.density}
            value={preferences.density}
            options={densities.map((density) => ({ value: density, label: t.densities[density] }))}
            onValueChange={(density) => {
              commit({ density });
            }}
          />
        }
      />
      <ControlRow
        anchor="look.scale"
        restore={restoring(typography.scale !== initial.scale, {
          typography: { scale: initial.scale },
        })}
        title={t.scale}
        description={t.scaleHint(os)}
        control={
          <RangeControl
            value={typography.scale}
            range={ranges.scale}
            label={t.scale}
            format={percent}
            onPreview={(scale) => {
              preview({ typography: { scale } });
            }}
            onCommit={(scale) => {
              commit({ typography: { scale } });
            }}
          />
        }
      />
      {source === "custom" ? (
        <>
          <ControlRow
            anchor="look.uiFont"
            restore={restoring(typography.fonts.ui !== initial.fonts.ui, {
              typography: { fonts: { ui: initial.fonts.ui } },
            })}
            title={t.uiFont}
            description={t.uiFontHint}
            control={
              <ChoiceSelect
                label={t.uiFont}
                value={typography.fonts.ui}
                options={fontOptions(uiFonts, text.fonts, theme)}
                onValueChange={(ui) => {
                  commit({ typography: { fonts: { ui } } });
                }}
              />
            }
          />
          <ControlRow
            anchor="look.contentFont"
            restore={restoring(typography.fonts.content !== initial.fonts.content, {
              typography: { fonts: { content: initial.fonts.content } },
            })}
            title={t.contentFont}
            description={t.contentFontHint}
            control={
              <ChoiceSelect
                label={t.contentFont}
                value={typography.fonts.content}
                options={fontOptions(contentFonts, text.fonts, theme)}
                onValueChange={(content) => {
                  commit({ typography: { fonts: { content } } });
                }}
              />
            }
          />
          <ControlRow
            anchor="look.codeFont"
            restore={restoring(typography.fonts.code !== initial.fonts.code, {
              typography: { fonts: { code: initial.fonts.code } },
            })}
            title={t.codeFont}
            description={t.codeFontHint}
            control={
              <ChoiceSelect
                label={t.codeFont}
                value={typography.fonts.code}
                options={fontOptions(codeFonts, text.fonts, theme)}
                onValueChange={(code) => {
                  commit({ typography: { fonts: { code } } });
                }}
              />
            }
          />
          <ControlRow
            anchor="look.opticalSizing"
            restore={restoring(typography.opticalSizing !== initial.opticalSizing, {
              typography: { opticalSizing: initial.opticalSizing },
            })}
            title={t.opticalSizing}
            description={t.opticalSizingHint}
            control={
              <Switch
                size="sm"
                checked={typography.opticalSizing}
                aria-label={t.opticalSizing}
                onCheckedChange={(opticalSizing) => {
                  commit({ typography: { opticalSizing } });
                }}
              />
            }
          />
          <ControlRow
            anchor="look.ligatures"
            restore={restoring(typography.ligatures !== initial.ligatures, {
              typography: { ligatures: initial.ligatures },
            })}
            title={t.ligatures}
            description={t.ligaturesHint}
            control={
              <Switch
                size="sm"
                checked={typography.ligatures}
                aria-label={t.ligatures}
                onCheckedChange={(ligatures) => {
                  commit({ typography: { ligatures } });
                }}
              />
            }
          />
          <RoleEditor preferences={preferences} preview={preview} commit={commit} />
        </>
      ) : null}
    </Section>
  );
}
