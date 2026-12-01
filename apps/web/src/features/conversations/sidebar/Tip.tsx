import { useId, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Kbd } from "../../../components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";

export function Tip({
  label,
  shortcut = null,
  side = "bottom",
  described = false,
  children,
}: {
  readonly label: ReactNode;
  readonly shortcut?: string | null;
  readonly side?: ComponentProps<typeof TooltipContent>["side"];
  readonly described?: boolean;
  readonly children: ReactElement;
}) {
  const id = useId();
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={children} aria-describedby={described ? id : undefined} />
        <TooltipContent side={side}>
          {label}
          {shortcut === null ? null : <Kbd>{shortcut}</Kbd>}
        </TooltipContent>
      </Tooltip>
      {described ? (
        <span id={id} className="sr-only">
          {label}
        </span>
      ) : null}
    </>
  );
}
