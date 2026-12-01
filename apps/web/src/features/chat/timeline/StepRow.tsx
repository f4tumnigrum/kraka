import {
  Brain,
  ChevronRight,
  CircleAlert,
  FilePenLine,
  FileSearch,
  Globe,
  ListChecks,
  ShieldAlert,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { memo, type ReactNode } from "react";
import { cn } from "../../../lib/utils";
import {
  type ItemNode,
  type TempNode,
  type Text,
  type TimelineNode,
  type ToolItem,
  type ToolNode,
  sentence,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { ApprovalCard, QuestionCard, SubagentCard } from "./Cards";
import { useTimelineScope } from "./timeline-context";
import { useOpen } from "./open";
import { Prose, useStreamed } from "./Prose";
import { useLiveText, useOutput } from "./timelines";
import { bytesLabel, durationLabel, toolSubject, toolTitle } from "./words";

const verbIcons: Readonly<Record<string, LucideIcon>> = {
  read: FileSearch,
  read_file: FileSearch,
  search: FileSearch,
  history_search: FileSearch,
  tool_search: FileSearch,
  edit: FilePenLine,
  edit_file: FilePenLine,
  write_file: FilePenLine,
  apply_patch: FilePenLine,
  delete: FilePenLine,
  move: FilePenLine,
  execute: SquareTerminal,
  shell: SquareTerminal,
  code: SquareTerminal,
  fetch: Globe,
  web_fetch: Globe,
  web_search: Globe,
  plan: ListChecks,
};

export function iconOf(verb: string): LucideIcon {
  return verbIcons[verb] ?? Wrench;
}

export function Row({
  icon: Icon,
  title,
  subject,
  code = false,
  meta,
  tone = "plain",
  busy = false,
  open,
  onToggle,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly subject?: string | null;
  readonly code?: boolean;
  readonly meta?: ReactNode;
  readonly tone?: "plain" | "error" | "warn";
  readonly busy?: boolean;
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly children?: ReactNode;
}) {
  const head = (
    <>
      <Icon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0 stroke-[1.8]",
          tone === "error" ? "text-destructive" : "text-muted-foreground/80",
        )}
      />
      <span
        className={cn(
          "shrink-0 text-ui-label",
          tone === "error"
            ? "text-destructive"
            : busy
              ? "ink-busy"
              : "text-foreground/85 group-hover/step:text-foreground",
        )}
      >
        {title}
      </span>
      {subject === null || subject === undefined || subject === "" ? null : (
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-muted-foreground group-hover/step:text-foreground",
            code ? "font-mono text-code" : "text-ui-label",
          )}
        >
          {subject}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-ui-micro text-muted-foreground tabular-nums group-hover/step:text-foreground">
        {meta}
      </span>
    </>
  );
  return (
    <div data-slot="step" data-open={open === true ? "" : undefined} className="min-w-0">
      {onToggle === undefined ? (
        <div className="group/step flex h-7 min-w-0 items-center gap-2 px-1.5">{head}</div>
      ) : (
        <button
          type="button"
          aria-expanded={open === true}
          className="group/step flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          onClick={onToggle}
        >
          {head}
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 shrink-0 stroke-[1.8] text-muted-foreground/60 transition-transform duration-150",
              open === true && "rotate-90",
            )}
          />
        </button>
      )}
      {open === true ? (
        <div className="mt-1 mb-2 ml-[1.375rem] flex min-w-0 flex-col gap-2">{children}</div>
      ) : null}
    </div>
  );
}

export function Block({
  label,
  children,
  wrap = true,
}: {
  readonly label?: string;
  readonly children: ReactNode;
  readonly wrap?: boolean;
}) {
  return (
    <div className="min-w-0">
      {label === undefined ? null : (
        <p className="mb-1 text-ui-micro text-muted-foreground">{label}</p>
      )}
      <pre
        className={cn(
          "scrollbar-none max-h-80 overflow-auto rounded-md bg-(--section) px-2.5 py-2 font-mono text-code text-foreground/85 ring-1 ring-(--section-edge)",
          wrap ? "[overflow-wrap:anywhere] whitespace-pre-wrap" : "whitespace-pre",
        )}
      >
        {children}
      </pre>
    </div>
  );
}

function LiveOutputTail({
  block,
  lines = 12,
}: {
  readonly block: string;
  readonly lines?: number;
}) {
  const text = useText();
  const { store } = useTimelineScope();
  const tail = useOutput(store, block);
  if (tail === null || (tail.lines.length === 0 && tail.open === "")) {
    return null;
  }
  const shown = [...tail.lines.slice(-(lines - 1)), tail.open].join("\n");
  return (
    <Block label={text.timeline.output} wrap={false}>
      {tail.skipped > 0 ? `${text.timeline.outputSkipped(tail.skipped)}\n` : null}
      {shown}
    </Block>
  );
}

function statusOf(
  text: Text,
  data: ToolItem,
): { readonly label: string | null; readonly tone: "plain" | "error" } {
  if (data.state !== "ended") {
    return {
      label:
        data.state === "running" || data.state === "composing"
          ? null
          : text.timeline.toolStates[data.state],
      tone: data.state === "malformed" || data.state === "partial" ? "error" : "plain",
    };
  }
  const status = data.result?.status ?? "ok";
  return status === "ok"
    ? { label: null, tone: "plain" }
    : {
        label: text.timeline.toolStatuses[status],
        tone: status === "cancelled" ? "plain" : "error",
      };
}

function ComposingInput({ block }: { readonly block: string }) {
  const { store } = useTimelineScope();
  const tail = useLiveText(store, block);
  return tail === "" ? null : <Block>{tail.length > 2000 ? `…${tail.slice(-2000)}` : tail}</Block>;
}

const ToolRow = memo(function ToolRow({ node }: { readonly node: ToolNode }) {
  const text = useText();
  const { language } = useTimelineScope();
  const data = node.row.data;
  const asking =
    data.state === "awaiting_approval" ||
    node.approvals.some((row) => row.data.state === "pending") ||
    node.questions.some((row) => row.data.state === "pending");
  const running = data.state === "running" || data.state === "composing" || data.state === "called";
  const failed =
    data.state === "ended" && data.result?.status !== "ok" && data.result?.status !== "cancelled";
  const [open, toggle] = useOpen(
    node.slot,
    asking || failed || (running && data.live !== undefined),
  );
  const status = statusOf(text, data);
  const subject = toolSubject(data);
  const result = data.result;
  const meta = (
    <>
      {data.unapproved === true ? (
        <span className="inline-flex items-center gap-1 text-destructive">
          <ShieldAlert className="size-3 stroke-[1.8]" aria-hidden />
          {text.timeline.unapproved}
        </span>
      ) : null}
      {data.nested === undefined || data.nested.total === 0 ? null : (
        <span>{`${String(data.nested.ended)}/${String(data.nested.total)}`}</span>
      )}
      {status.label === null ? null : (
        <span className={status.tone === "error" ? "text-destructive" : undefined}>
          {status.label}
        </span>
      )}
      {result?.exit_code === undefined || result.exit_code === 0 ? null : (
        <span>{text.timeline.exitCode(result.exit_code)}</span>
      )}
      {result?.duration_ms === undefined ? null : (
        <span>{durationLabel(text, result.duration_ms)}</span>
      )}
    </>
  );
  const shown = result?.content?.find((part) => part.kind === "text")?.text;
  const input = data.input ?? data.input_head;
  return (
    <Row
      icon={failed ? CircleAlert : iconOf(data.display?.kind ?? data.stands_for ?? data.name ?? "")}
      title={toolTitle(text, data, (name) => sentence(language, `enum.ToolName.${name}`))}
      subject={subject?.text ?? null}
      code={subject?.code ?? false}
      meta={meta}
      tone={status.tone}
      busy={running && !asking}
      open={open}
      onToggle={toggle}
    >
      {data.stands_for === undefined ? null : (
        <p className="text-ui-micro text-muted-foreground">{text.timeline.viaLibrary}</p>
      )}
      {data.state === "incomplete" ? (
        <p className="text-ui-caption text-muted-foreground">{text.timeline.incompleteCall}</p>
      ) : data.state === "partial" || data.state === "malformed" ? (
        <p className="text-ui-caption text-muted-foreground">{text.timeline.notACall}</p>
      ) : null}
      {data.input_invalid === true ? (
        <p className="text-ui-caption text-destructive">{text.timeline.inputInvalid}</p>
      ) : null}
      {node.block !== null ? (
        <ComposingInput block={node.block} />
      ) : input === undefined ? null : (
        <Block label={text.timeline.arguments}>{JSON.stringify(input, null, 2)}</Block>
      )}
      {(data.input_cut ?? []).length === 0 ? null : (
        <p className="text-ui-micro text-muted-foreground">{text.timeline.inputCut}</p>
      )}
      {data.started === undefined ? null : (
        <p className="text-ui-micro text-muted-foreground">
          {[
            text.timeline.authz[data.started.authz.by],
            data.assurance === undefined ? null : text.list.guards[data.assurance.level],
            data.assurance?.basis === "derived" ? text.timeline.assuranceDerived : null,
            data.background === true ? text.timeline.background : null,
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </p>
      )}
      {node.children.length === 0 ? null : (
        <div
          className="flex flex-col border-l border-(--section-edge) pl-1.5"
          data-slot="nested-calls"
        >
          {node.children.map((child) => (
            <ToolRow key={child.slot} node={child} />
          ))}
        </div>
      )}
      {node.approvals.map((row) => (
        <ApprovalCard key={row.key} row={row} />
      ))}
      {node.questions.map((row) => (
        <QuestionCard key={row.key} row={row} />
      ))}
      {node.subagents.map((row) => (
        <SubagentCard key={row.key} row={row} />
      ))}
      {data.live !== undefined && data.state === "running" ? (
        <LiveOutputTail block={data.live.block_id} />
      ) : null}
      {shown === undefined ? null : (
        <Block label={text.timeline.result} wrap={false}>
          {shown.text}
          {shown.full === undefined ? null : `\n… ${bytesLabel(language, shown.bytes)}`}
        </Block>
      )}
      {result?.status === "interrupted" && result.by === "control" ? (
        <p className="text-ui-caption text-muted-foreground">{text.timeline.resultUnknown}</p>
      ) : null}
      {(result?.files ?? []).length === 0 ? null : (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 font-mono text-code text-muted-foreground">
          {(result?.files ?? []).map((file) => (
            <li key={file.path} className="truncate">
              {file.path}
            </li>
          ))}
          {result?.files_more === true && result.files_count !== undefined ? (
            <li className="font-sans text-ui-micro">
              {text.timeline.filesMore(result.files_count)}
            </li>
          ) : null}
        </ul>
      )}
    </Row>
  );
});

const ReasoningRow = memo(function ReasoningRow({ node }: { readonly node: ItemNode | TempNode }) {
  const text = useText();
  const data = node.kind === "item" && node.row.data.kind === "reasoning" ? node.row.data : null;
  const [open, toggle] = useOpen(node.slot);
  const streamed = useStreamed(node.kind === "item" ? (node.text ?? "") : "", node.block, open);
  const live = node.block !== null;
  const hidden = data?.form === "none";
  return (
    <Row
      icon={Brain}
      title={
        live
          ? text.timeline.thinking
          : hidden
            ? text.timeline.reasoning.none
            : text.timeline.thought
      }
      subject={
        open || hidden
          ? null
          : (streamed.text
              .slice(live ? -160 : 0, live ? undefined : 160)
              .split("\n")
              .at(-1) ?? "")
      }
      busy={live}
      meta={data?.superseded === true ? text.timeline.superseded : null}
      {...(hidden ? {} : { open, onToggle: toggle })}
    >
      <Prose text={streamed.text} live={streamed.live} muted />
      {data?.state === "partial" || data?.state === "incomplete" ? (
        <p className="text-ui-micro text-muted-foreground">{text.timeline.unfinished}</p>
      ) : null}
    </Row>
  );
});

const TempRow = memo(function TempRow({ node }: { readonly node: TempNode }) {
  const text = useText();
  const { language } = useTimelineScope();
  const [open, toggle] = useOpen(node.slot);
  const name = node.name ?? "";
  const title =
    sentence(language, `enum.ToolName.${name}`) ?? (name === "" ? text.timeline.kinds.tool : name);
  return (
    <Row
      icon={iconOf(name)}
      title={title}
      subject={text.timeline.toolStates.composing}
      busy
      open={open}
      onToggle={toggle}
    >
      <ComposingInput block={node.block} />
    </Row>
  );
});

export const StepRow = memo(function StepRow({ node }: { readonly node: TimelineNode }) {
  const text = useText();
  const { language } = useTimelineScope();
  const [open, toggle] = useOpen(node.slot);
  switch (node.kind) {
    case "tool":
      return <ToolRow node={node} />;
    case "temp":
      return node.frame === "reasoning" ? <ReasoningRow node={node} /> : <TempRow node={node} />;
    case "hosted": {
      const call = node.call?.data;
      const result = node.result?.data;
      const name = call?.name ?? result?.name ?? "";
      const sources = result?.sources ?? [];
      let query = call?.arguments?.text ?? "";
      try {
        const parsed: unknown = JSON.parse(query);
        const found =
          typeof parsed === "object" && parsed !== null
            ? (parsed as Record<string, unknown>)["query"]
            : null;
        query = typeof found === "string" ? found : query;
      } catch {
        query = call?.arguments?.text ?? "";
      }
      return (
        <Row
          icon={Globe}
          title={sentence(language, `enum.ToolName.${name}`) ?? name}
          subject={query}
          meta={
            result?.status === "error" ? text.timeline.toolStatuses.error : text.timeline.hosted
          }
          tone={result?.status === "error" ? "error" : "plain"}
          busy={result === undefined}
          {...(sources.length === 0 ? {} : { open, onToggle: toggle })}
        >
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-ui-caption text-muted-foreground">
            {sources.map((source) => (
              <li key={source.url} className="truncate">
                {source.title ?? source.url}
              </li>
            ))}
          </ul>
        </Row>
      );
    }
    case "item": {
      const data = node.row.data;
      switch (data.kind) {
        case "reasoning":
          return <ReasoningRow node={node} />;
        case "assistant_text":
          return (
            <Row
              icon={Wrench}
              title={text.timeline.superseded}
              subject={open ? null : (node.text ?? "").slice(0, 160)}
              open={open}
              onToggle={toggle}
            >
              <Prose text={node.text ?? ""} live={false} muted />
            </Row>
          );
        case "context_note":
          return (
            <Row
              icon={ListChecks}
              title={text.timeline.kinds.context_note}
              subject={data.label}
              meta={data.bytes === undefined ? null : bytesLabel(language, data.bytes)}
              {...(data.content === undefined ? {} : { open, onToggle: toggle })}
            >
              <Block>{data.content?.text ?? ""}</Block>
            </Row>
          );
        case "hook":
          return (
            <Row
              icon={Wrench}
              title={text.timeline.kinds.hook}
              subject={`${data.hook_id} · ${data.event} · ${data.effect}`}
              meta={durationLabel(text, data.duration_ms)}
              tone={data.effect === "blocked" ? "error" : "plain"}
            />
          );
        case "plan":
          return (
            <Row
              icon={ListChecks}
              title={text.timeline.kinds.plan}
              subject={`${String(data.entries.filter((entry) => entry.status === "completed").length)}/${String(data.entries.length)}`}
              open={open}
              onToggle={toggle}
            >
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-ui-caption">
                {data.entries.map((entry, index) => (
                  <li
                    key={index}
                    className={
                      entry.status === "completed"
                        ? "text-muted-foreground line-through"
                        : "text-foreground/85"
                    }
                  >
                    {entry.text}
                  </li>
                ))}
              </ul>
            </Row>
          );
        case "opaque":
          return (
            <Row
              icon={Wrench}
              title={text.timeline.kinds.opaque}
              subject={data.native_kind ?? null}
              meta={
                data.opaque_bytes === undefined ? null : bytesLabel(language, data.opaque_bytes)
              }
            />
          );
        case "notice":
          return (
            <Row
              icon={Wrench}
              title={text.timeline.kinds.notice}
              subject={
                data.text?.text ??
                (data.fallback.text === "" ? (data.code ?? "") : data.fallback.text)
              }
            />
          );
        case "event":
          return <Row icon={Wrench} title={text.timeline.kinds.event} subject={data.event} />;
        case "user_input":
        case "tool":
        case "hosted_tool":
        case "interjection":
        case "compaction":
        case "handoff":
        case "parking":
        case "rewind":
        case "cont":
        case "unknown":
          return null;
      }
    }
    case "approval":
    case "question":
    case "subagent":
      return null;
  }
});
