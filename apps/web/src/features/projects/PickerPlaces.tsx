import { type HostPlaces, pickerPlaces } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";

export function PickerPlaces({
  label,
  places,
  current,
  onSelect,
}: {
  readonly label: string;
  readonly places: HostPlaces | null;
  readonly current: string | null;
  readonly onSelect: (path: string) => void;
}) {
  const text = useText();
  const shown = places === null ? [] : pickerPlaces(places);
  if (shown.length === 0) return null;
  return (
    <nav
      aria-label={label}
      data-slot="picker-places"
      className="flex min-h-6 min-w-0 items-center gap-2 text-ui-caption"
    >
      <span className="shrink-0 text-muted-foreground/70">{label}</span>
      <ul className="scrollbar-none m-0 flex min-w-0 list-none items-center gap-0.5 overflow-x-auto p-0">
        {shown.map((place) => {
          const here = place.path === current;
          const name =
            place.kind === "home"
              ? text.projects.places.home
              : (place.path
                  .split(places?.separator ?? "/")
                  .filter((part) => part !== "")
                  .at(-1) ?? place.path);
          return (
            <li key={place.path} className="shrink-0">
              <button
                type="button"
                title={place.path}
                aria-current={here ? "location" : undefined}
                className={cn(
                  "rounded-[calc(var(--radius)-4px)] px-1.5 py-0.5 text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60",
                  here && "font-medium text-foreground",
                )}
                onClick={() => {
                  onSelect(place.path);
                }}
              >
                {name}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
