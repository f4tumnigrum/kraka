import {
  type AccountQuota,
  type Catalog,
  type Language,
  quotaAccounts,
  quotaGlance,
} from "@kraka/interface-core";
import { Gauge } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../../components/ui/hover-card";
import { MenuSurface } from "../../components/ui/menu-surface";
import { useText } from "../../shared/i18n/text";
import { QuotaCard } from "./QuotaCard";

export function UsageButton({
  catalog,
  quotas,
  language,
  onOpen,
}: {
  readonly catalog: Catalog;
  readonly quotas: readonly AccountQuota[];
  readonly language: Language;
  readonly onOpen: () => void;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(0);
  return (
    <HoverCard
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setNow(Date.now());
        }
        setOpen(next);
      }}
    >
      <HoverCardTrigger
        delay={150}
        closeDelay={100}
        render={
          <Button
            variant="sidebar"
            size="icon-sm"
            data-slot="usage-button"
            aria-label={text.settings.usage}
            onClick={() => {
              setOpen(false);
              onOpen();
            }}
          >
            <Gauge className="size-4 stroke-[1.6]" />
          </Button>
        }
      />
      <HoverCardContent
        render={<MenuSurface />}
        side="top"
        align="end"
        sideOffset={8}
        alignOffset={-32}
        className="w-[17rem]"
      >
        <QuotaCard
          groups={quotaGlance(quotaAccounts(catalog, quotas, now))}
          language={language}
          now={now}
        />
      </HoverCardContent>
    </HoverCard>
  );
}
