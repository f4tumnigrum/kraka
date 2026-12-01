import type { Language } from "@kraka/interface-core";
import type { EnvironmentClient } from "./contract";
import { unconnected } from "./unconnected";

export async function environmentFor(language: Language): Promise<EnvironmentClient> {
  if (process.env.NODE_ENV !== "production") {
    const { sampleEnvironment } = await import("../dev/sample");
    return sampleEnvironment({ language });
  }
  return unconnected();
}
