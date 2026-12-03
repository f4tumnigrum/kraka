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
    const [{ sampleWork }, { sampleFlags }] = await Promise.all([
      import("../dev/sample-world"),
      import("../dev/sample-flags"),
    ]);
    const access = globalThis.localStorage?.getItem("kraka.sample.access");
    const flags = sampleFlags(globalThis.location?.search ?? "", access === "limited");
    return sampleWork({ language, access: flags.owner ? "full" : "limited", flags });
  }
  return liveWork(link ?? offlineLink());
}
