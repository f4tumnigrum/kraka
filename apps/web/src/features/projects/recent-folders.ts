import { type RecentPlaces, brand, parseRecentPlaces, rememberPlace } from "@kraka/interface-core";

const key = `${brand.id}:recent-folders`;

export function readRecentFolders(): RecentPlaces {
  try {
    return parseRecentPlaces(JSON.parse(globalThis.localStorage?.getItem(key) ?? "{}"));
  } catch {
    return {};
  }
}

export function saveRecentFolder(environment: string, path: string): RecentPlaces {
  const next = rememberPlace(readRecentFolders(), environment, path);
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(next));
  } catch {
    return next;
  }
  return next;
}
