import { TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import { useReadable } from "../../hooks/use-readable";
import type { Platform } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";

export function HostNotice({
  platform,
}: {
  readonly platform: Pick<Platform, "host" | "relaunch">;
}) {
  const text = useText();
  const state = useReadable(platform.host);
  if (state === "ready") {
    return null;
  }
  return (
    <div
      role={state === "failed" ? "alert" : "status"}
      data-testid="host-notice"
      className="mx-3 mt-3 flex items-center gap-3 rounded-lg bg-(--control) px-3 py-2 text-ui-body ring-1 ring-foreground/10"
    >
      <TriangleAlert className="size-4 shrink-0 text-foreground/55" aria-hidden />
      <p className="min-w-0 flex-1">{text.host[state]}</p>
      {state === "failed" ? (
        <Button size="sm" onClick={platform.relaunch}>
          {text.host.restart}
        </Button>
      ) : null}
    </div>
  );
}
