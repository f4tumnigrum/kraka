import { Autocomplete } from "@base-ui/react/autocomplete";
import { Input } from "../../components/ui/input";
import { cn } from "../../lib/utils";

const field =
  "h-7 rounded-lg border-0 bg-(--control) px-2 text-ui-label text-foreground/88 shadow-none placeholder:text-muted-foreground hover:bg-(--control-hover) focus-visible:ring-2 focus-visible:ring-ring/50 md:text-ui-label dark:bg-(--control) dark:hover:bg-(--control-hover)";

export function SshHostField({
  id,
  value,
  hosts,
  placeholder,
  invalid,
  onChange,
}: {
  readonly id: string;
  readonly value: string;
  readonly hosts: readonly string[];
  readonly placeholder: string;
  readonly invalid: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Autocomplete.Root
      items={hosts}
      value={value}
      onValueChange={(next) => {
        onChange(next);
      }}
      openOnInputClick
    >
      <Autocomplete.Input
        id={id}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        aria-invalid={invalid}
        render={<Input className={field} />}
      />
      <Autocomplete.Portal>
        <Autocomplete.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
          <Autocomplete.Popup
            data-slot="ssh-hosts"
            className="max-h-[min(14rem,var(--available-height))] w-(--anchor-width) max-w-(--available-width) overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 data-empty:hidden"
          >
            <Autocomplete.List className="max-h-[min(14rem,var(--available-height))] scroll-py-1 overflow-y-auto overscroll-contain p-1">
              {(host: string) => (
                <Autocomplete.Item
                  key={host}
                  value={host}
                  className={cn(
                    "flex w-full cursor-default items-center rounded-md px-1.5 py-1 text-ui-label outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground",
                  )}
                >
                  <span className="min-w-0 truncate">{host}</span>
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
