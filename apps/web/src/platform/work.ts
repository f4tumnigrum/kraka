import type { Language } from "@kraka/interface-core";
import type { Platform } from "./contract";
import type { EnvironmentLink } from "./live/link";
import { liveWork } from "./live/live-platform";
import { offlineLink } from "./live/offline-link";

export async function workFor(
  language: Language,
  link: EnvironmentLink | null,
): Promise<Pick<Platform, "work" | "threads">> {
  if (process.env.NODE_ENV !== "production" && process.env.KRAKA_WEB_WORK !== "live") {
    const { sampleWork } = await import("../dev/sample-world");
    return sampleWork({ language });
  }
  return liveWork(link ?? offlineLink());
}
