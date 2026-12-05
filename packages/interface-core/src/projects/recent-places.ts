export const maxRecentPlaces = 5;

export type RecentPlaces = Readonly<Record<string, readonly string[]>>;

export function rememberPlace(
  recent: RecentPlaces,
  environment: string,
  path: string,
): RecentPlaces {
  const held = recent[environment] ?? [];
  const next = [path, ...held.filter((known) => known !== path)].slice(0, maxRecentPlaces);
  return { ...recent, [environment]: next };
}

export function parseRecentPlaces(value: unknown): RecentPlaces {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, readonly string[]> = {};
  for (const [key, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    const paths = list.filter(
      (item): item is string => typeof item === "string" && item !== "" && item.length <= 4096,
    );
    out[key] = [...new Set(paths)].slice(0, maxRecentPlaces);
  }
  return out;
}
