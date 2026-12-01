import { RotateCcw, Undo2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAppearance } from "../../../design-system/appearance/appearance-context";
import { Button } from "../../../components/ui/button";
import { useReadable } from "../../../hooks/use-readable";
import type { Platform } from "../../../platform/contract";
import {
  type AppearancePatch,
  type Preferences,
  applyPatch,
  isDefault,
  resetPatch,
  restorePatch,
  samePreferences,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { ThemeSection } from "./ThemeSection";
import { TransparencySection } from "./TransparencySection";
import { TypographySection } from "./TypographySection";
import { WallpaperSection } from "./WallpaperSection";
import { SettingsHeader } from "../SettingsHeader";

export type AppearanceSettingsHost = Pick<
  Platform,
  "preferences" | "surface" | "os" | "wallpapers" | "copyText" | "openLink"
>;
interface Reset {
  readonly before: Preferences;
  readonly after: Preferences;
}

export function AppearancePage({ platform }: { readonly platform: AppearanceSettingsHost }) {
  const text = useText();
  const look = text.look;
  const appearance = useAppearance();
  const preferences = useReadable(appearance);
  const saved = useReadable(platform.preferences);
  const surface = useReadable(platform.surface);
  const [failed, setFailed] = useState(false);
  const [reset, setReset] = useState<Reset | null>(null);

  useEffect(() => {
    return () => {
      appearance.preview(null);
    };
  }, [appearance]);

  const commit = useCallback(
    (patch: AppearancePatch): void => {
      setFailed(false);
      appearance.commit(patch).catch(() => {
        setFailed(true);
      });
    },
    [appearance],
  );
  const preview = useCallback(
    (patch: AppearancePatch | null): void => {
      appearance.preview(patch);
    },
    [appearance],
  );

  const undoable = reset !== null && samePreferences(reset.after, saved);
  const action = undoable ? (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        commit(restorePatch(reset.before));
        setReset(null);
      }}
    >
      <Undo2 data-icon="inline-start" />
      {look.undo}
    </Button>
  ) : isDefault(saved) ? null : (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        setReset({ before: saved, after: applyPatch(saved, resetPatch) });
        commit(resetPatch);
      }}
    >
      <RotateCcw data-icon="inline-start" />
      {look.reset}
    </Button>
  );

  return (
    <>
      <SettingsHeader
        title={text.settings.appearance}
        description={look.description}
        saveFailed={failed}
        action={action}
      />
      <ThemeSection
        preferences={preferences}
        platform={platform}
        surface={surface}
        preview={preview}
        commit={commit}
      />
      <TypographySection
        preferences={preferences}
        os={platform.os}
        preview={preview}
        commit={commit}
      />
      <WallpaperSection
        wallpaper={preferences.wallpaper}
        wallpapers={platform.wallpapers}
        preview={preview}
        commit={commit}
      />
      <TransparencySection
        preferences={preferences}
        surface={surface}
        wallpapers={platform.wallpapers}
        os={platform.os}
        preview={preview}
        commit={commit}
      />
    </>
  );
}
