import type { Language } from "@kraka/interface-core";
import type { ReactElement } from "react";
import { MenuSurface } from "../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import type { DevicesClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { DevicesPanel } from "./DevicesPanel";

export function DevicesButton({
  trigger,
  tip,
  client,
  owner,
  language,
  place,
  copy,
  open,
}: {
  readonly trigger: ReactElement;
  readonly tip: string;
  readonly client: DevicesClient;
  readonly owner: boolean;
  readonly language: Language;
  readonly place: string;
  readonly copy: (text: string) => Promise<void>;
  readonly open: (url: string) => void;
}) {
  const text = useText();
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger render={trigger} />} />
        <TooltipContent side="top">{tip}</TooltipContent>
      </Tooltip>
      <PopoverContent
        render={<MenuSurface />}
        side="top"
        align="start"
        sideOffset={8}
        aria-label={text.devices.list}
        className="w-[19rem] gap-0 text-foreground"
      >
        <DevicesPanel
          client={client}
          owner={owner}
          language={language}
          place={place}
          copy={copy}
          open={open}
          className="py-1"
        />
      </PopoverContent>
    </Popover>
  );
}
