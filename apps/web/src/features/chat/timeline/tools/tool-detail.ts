import { useEffect, useState } from "react";
import type { ThreadTool, ToolDetail } from "@kraka/interface-core";
import { useTimelineScope } from "../timeline-context";

export interface LoadedDetail {
  readonly detail: ToolDetail | null;
  readonly failed: boolean;
}

export function useToolDetail(tool: ThreadTool): LoadedDetail {
  const { session } = useTimelineScope();
  const [loaded, setLoaded] = useState<LoadedDetail>({ detail: null, failed: false });
  const version = `${tool.status}:${tool.output ?? ""}`;
  useEffect(() => {
    let current = true;
    void version;
    session.toolDetail(tool.id).then(
      (detail) => {
        if (current) {
          setLoaded({ detail, failed: false });
        }
      },
      () => {
        if (current) {
          setLoaded((before) => ({ detail: before.detail, failed: true }));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [session, tool.id, version]);
  return loaded;
}
