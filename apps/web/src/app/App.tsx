import { CSPProvider } from "@base-ui/react/csp-provider";
import { Backdrop } from "../design-system/appearance/Backdrop";
import { AppearanceContext } from "../design-system/appearance/appearance-context";
import type { LiveAppearance } from "../design-system/appearance/live-appearance";
import { TooltipProvider } from "../components/ui/tooltip";
import { Frame } from "./frame/Frame";
import { useReadable } from "../hooks/use-readable";
import type { Platform } from "../platform/contract";
import { textsFor } from "@kraka/interface-core";
import { TextContext } from "../shared/i18n/text";

export function App({
  platform,
  appearance,
}: {
  readonly platform: Platform;
  readonly appearance: LiveAppearance;
}) {
  const { language } = useReadable(platform.language);
  const { clock } = useReadable(platform.behavior);
  return (
    <CSPProvider disableStyleElements>
      <TextContext value={textsFor(language, clock)}>
        <AppearanceContext value={appearance}>
          <TooltipProvider delay={600}>
            <Backdrop appearance={appearance} wallpapers={platform.wallpapers} />
            <Frame platform={platform} />
          </TooltipProvider>
        </AppearanceContext>
      </TextContext>
    </CSPProvider>
  );
}
