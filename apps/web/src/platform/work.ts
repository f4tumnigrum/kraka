import type { Language } from "@kraka/interface-core";
import type { Platform } from "./contract";
import { unconnected } from "./unconnected";

export async function workFor(language: Language): Promise<Pick<Platform, "work" | "threads">> {
  if (process.env.NODE_ENV !== "production") {
    const { sampleWork } = await import("../dev/sample-world");
    return sampleWork({ language });
  }
  return unconnected();
}
