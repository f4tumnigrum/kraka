import { useEffect, useState } from "react";
import type { ThreadTool, ToolDetail } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { DiffView } from "./DiffView";
import { useTimelineScope } from "./timeline-context";

function Block({ label, children }: { readonly label?: string; readonly children: string }) {
  return (
    <div className="min-w-0">
      {label === undefined ? null : (
        <p className="mb-1 text-ui-micro text-muted-foreground">{label}</p>
      )}
      <pre className="scrollbar-none max-h-80 overflow-auto rounded-lg bg-(--section) px-3 py-2 font-mono text-code whitespace-pre text-foreground/85 ring-1 ring-(--section-edge)">
        {children}
      </pre>
    </div>
  );
}

export function ToolDetailView({ tool }: { readonly tool: ThreadTool }) {
  const text = useText();
  const { session } = useTimelineScope();
  const [detail, setDetail] = useState<ToolDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const version = `${tool.status}:${tool.output ?? ""}`;
  useEffect(() => {
    let current = true;
    void version;
    session.toolDetail(tool.id).then(
      (found) => {
        if (current) {
          setDetail(found);
        }
      },
      () => {
        if (current) {
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [session, tool.id, version]);
  if (detail === null) {
    const partial = tool.output ?? tool.input;
    return failed || partial === null ? (
      <p className="text-ui-caption text-muted-foreground">
        {failed ? text.timeline.noOutput : text.timeline.loading}
      </p>
    ) : (
      <Block>{partial}</Block>
    );
  }
  if (tool.kind === "command") {
    const command = tool.subject ?? "";
    const output = detail.output ?? "";
    return (
      <>
        <Block>{output === "" ? `$ ${command}` : `$ ${command}\n${output}`}</Block>
        {detail.truncated ? (
          <p className="text-ui-micro text-muted-foreground">{text.timeline.truncated}</p>
        ) : null}
      </>
    );
  }
  if (detail.changes.length > 0) {
    return (
      <>
        {detail.changes.map((file) => (
          <DiffView key={file.path} file={file} />
        ))}
      </>
    );
  }
  return (
    <>
      {tool.kind === "other" && detail.input !== null ? (
        <Block label={text.timeline.arguments}>{detail.input}</Block>
      ) : null}
      {detail.output === null || detail.output === "" ? (
        tool.status === "running" ? null : (
          <p className="text-ui-caption text-muted-foreground">{text.timeline.noOutput}</p>
        )
      ) : (
        <Block {...(tool.kind === "other" ? { label: text.timeline.output } : {})}>
          {detail.output}
        </Block>
      )}
    </>
  );
}
