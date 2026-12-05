import { useMemo } from "react";
import type { Platform } from "../platform/contract";
import { type Keys, resolveKeys } from "@kraka/interface-core";
import { useReadable } from "./use-readable";

export function useKeys(platform: Pick<Platform, "kind" | "os" | "keys">): Keys {
  const keymap = useReadable(platform.keys);
  return useMemo(
    () => resolveKeys(keymap, platform.os, platform.kind),
    [keymap, platform.os, platform.kind],
  );
}
