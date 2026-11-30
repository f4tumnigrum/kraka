import { createInterface } from "node:readline";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";

/**
 * Two scenarios for the compiled CLI peer. Task, run and member identities, the link from a member
 * to its coordinator's run, and the input a boundary or reset answers are local extensions of the
 * checked-in frame shapes. The test drives every held frame through the control channel.
 */
const obj = v.record(v.string(), v.unknown());
const wire = (x: unknown) => v.parse(obj, x);
const text = (x: unknown) => v.parse(v.string(), x);
const version = "2.1.332";
const questionRequest = "fixture-question-one";
const workflowTasks = [
  { id: "wf-a", run: "wf-a-run-0001", tool: "toolu_workflow_a" },
  { id: "wf-b", run: "wf-b-run-0001", tool: "toolu_workflow_b" },
] as const;
const members = [
  { id: "member-active", run: "member-active-run-1" },
  { id: "member-done", run: "member-done-run-1" },
] as const;
export const claudeWorkflowIds = {
  name: "release-notes",
  first: workflowTasks[0],
  sibling: workflowTasks[1],
  failed: { id: "wf-c", run: "wf-c-run-0001", tool: "toolu_workflow_c" },
  activeMember: members[0],
  finishedMember: members[1],
  subtask: { id: "subtask-one", run: "subtask-one-run-1", tool: "toolu_task_one" },
} as const;

export async function runClaudeWorkflowPeer(socket: WebSocket, scenario: "workflow" | "history") {
  const option = (name: string) =>
    process.argv.find((a) => a.startsWith(name + "="))?.slice(name.length + 1);
  const resume = option("--resume"),
    resumeAt = option("--resume-session-at");
  // A query that only reads the account or its models names no conversation.
  let session = text(resume ?? option("--session-id") ?? crypto.randomUUID());
  const cwd = realpathSync.native(process.cwd());
  const account = process.env.CLAUDE_CONFIG_DIR;
  const write = (frame: object) => process.stdout.write(JSON.stringify(frame) + "\n");
  const used = new Set<string>();
  const send = (kind: string, key: string, detail: unknown = null) => {
    used.add(session);
    socket.send(JSON.stringify({ kind, key, session, detail }));
  };
  const frame = (body: object, uuid: string = crypto.randomUUID()) => ({
    ...body,
    uuid,
    session_id: session,
  });

  // The saved conversation, as the SDK history readers expect to find it.
  const transcript = (id: string) => {
    if (!account) return null;
    const directory = join(account, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(directory, { recursive: true });
    return join(directory, id + ".jsonl");
  };
  let leaf: string | null = null;
  const saved = transcript(session);
  if (resume && saved && existsSync(saved)) {
    // The conversation continues from its last chain entry. Titles and other records carry no parent.
    for (const line of readFileSync(saved, "utf8").split("\n").filter(Boolean)) {
      const entry = wire(JSON.parse(line));
      if (typeof entry.uuid === "string" && "parentUuid" in entry) leaf = entry.uuid;
    }
  }
  function record(type: "user" | "assistant" | "system", uuid: string, content: string) {
    const file = transcript(session);
    if (!file) return;
    const message =
      type === "user"
        ? { role: "user", content }
        : type === "assistant"
          ? {
              id: "msg_" + uuid.slice(-8),
              type: "message",
              role: "assistant",
              model: "fixture-model",
              content: [{ type: "text", text: content }],
            }
          : undefined;
    appendFileSync(
      file,
      JSON.stringify({
        parentUuid: leaf,
        isSidechain: false,
        userType: "external",
        cwd,
        sessionId: session,
        version,
        gitBranch: "",
        type,
        ...(message ? { message } : { subtype: "local_command", content }),
        uuid,
        timestamp: new Date().toISOString(),
      }) + "\n",
    );
    leaf = uuid;
  }
  // A truncating resume moves the conversation's end to the named entry and saves that.
  if (resumeAt && process.env.KRAKA_CLAUDE_REWIND !== "files-only") {
    leaf = resumeAt;
    record("system", crypto.randomUUID(), "Resumed at an earlier entry");
  }
  send("boot", session, { resume: resume ?? null, resumeAt: resumeAt ?? null });

  let initialized = false,
    parent = "",
    held = false,
    terminal = false,
    question: (() => void) | null = null,
    compacting: string | null = null,
    clearing: string | null = null;
  const repeats = new Map<string, object>();
  const answered = (input: string) => ({ user_message_uuid: input, user_message_uuids: [input] });
  function init(input: string) {
    if (initialized) return;
    initialized = true;
    const row = frame({
      type: "system",
      subtype: "init",
      apiKeySource: "none",
      claude_code_version: version,
      cwd: process.cwd(),
      tools: ["Bash", "Edit", "Workflow", "Task", "TodoWrite", "AskUserQuestion"],
      mcp_servers: [],
      model: option("--model"),
      permissionMode: option("--permission-mode"),
      slash_commands: process.env.KRAKA_CLAUDE_COMMANDS === "none" ? [] : ["compact", "clear"],
      output_style: "default",
      skills: [],
      plugins: [],
      capabilities: ["interrupt_receipt_v1"],
    });
    send("init", input, { ...row, configuration: account ?? null });
    write(row);
  }
  function assistant(input: string, content: object[], uuid: string = crypto.randomUUID()) {
    write(
      frame(
        {
          type: "assistant",
          parent_tool_use_id: null,
          message: {
            id: "msg_" + uuid.slice(-8),
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-6",
            content,
            stop_reason: null,
            stop_sequence: null,
          },
          ...answered(input),
        },
        uuid,
      ),
    );
    return uuid;
  }
  function say(input: string, words: string) {
    const uuid = assistant(input, [{ type: "text", text: words, citations: null }]);
    record("assistant", uuid, words);
  }
  function finish(input: string, result: string) {
    if (terminal) return;
    terminal = true;
    held = false;
    write(
      frame({
        type: "result",
        subtype: "success",
        duration_ms: 1200,
        duration_api_ms: 900,
        is_error: false,
        num_turns: 1,
        result,
        stop_reason: "end_turn",
        terminal_reason: "completed",
        total_cost_usd: 0.0004,
        usage: {
          input_tokens: 114,
          output_tokens: 19,
          cache_read_input_tokens: 7,
          cache_creation_input_tokens: 0,
        },
        ...answered(input),
      }),
    );
    send("terminal", input);
  }
  function task(subtype: string, target: { id: string; run: string }, more: object = {}) {
    write(
      frame({
        type: "system",
        subtype,
        task_id: target.id,
        run_id: target.run,
        description: "Fixture task " + target.id,
        ...(subtype === "task_notification" ? { output_file: "", summary: "" } : {}),
        ...more,
      }),
    );
  }
  function launched(input: string, tool: string, structured: object, failed = false) {
    write(
      frame({
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: tool,
              content: failed ? "Workflow could not start" : "Workflow started in the background",
              is_error: failed,
            },
          ],
        },
        tool_use_result: structured,
        ...answered(input),
      }),
    );
  }
  function startWorkflows(input: string) {
    const { first, sibling, failed, subtask, name } = claudeWorkflowIds;
    const call = (id: string, tool: string, input: object) => ({
      type: "tool_use",
      id,
      name: tool,
      input,
    });
    assistant(input, [
      { type: "text", text: "Starting the release workflows", citations: null },
      call(first.tool, "Workflow", { name }),
      call(sibling.tool, "Workflow", { name }),
      call(failed.tool, "Workflow", { name }),
      call(subtask.tool, "Task", { description: "Check the changelog" }),
    ]);
    const workflow = { task_type: "local_workflow", workflow_name: name };
    // The first coordinator's task frame precedes its tool result. The sibling's follows it.
    task("task_started", first, { ...workflow, tool_use_id: first.tool });
    launched(input, first.tool, { taskId: first.id, workflowName: name });
    launched(input, sibling.tool, { taskId: sibling.id, workflowName: name });
    task("task_started", sibling, { ...workflow, tool_use_id: sibling.tool });
    // A launch that reports an error names no running workflow.
    task("task_started", failed, { ...workflow, tool_use_id: failed.tool });
    launched(input, failed.tool, { taskId: failed.id, error: "Workflow script failed" }, true);
    task("task_started", subtask, { task_type: "local_agent", tool_use_id: subtask.tool });
    for (const member of members)
      task("task_started", member, {
        task_type: "local_agent",
        parent_task_id: first.id,
        parent_run_id: first.run,
      });
    task("task_notification", claudeWorkflowIds.finishedMember, { status: "completed" });
    held = true;
    send("ready", input);
  }

  // Requests this peer makes of the SDK, such as a call to a tool the environment provided.
  const outstanding = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
  function ask(request: object) {
    const id = crypto.randomUUID(),
      reply = Promise.withResolvers<unknown>();
    outstanding.set(id, reply);
    write({ type: "control_request", request_id: id, request });
    return reply.promise;
  }
  let handshake: Promise<unknown> | undefined,
    rpc = 0;
  const mcp = (server: string, message: object) =>
    ask({ subtype: "mcp_message", server_name: server, message: { jsonrpc: "2.0", ...message } });
  async function callTool(detail: Record<string, unknown>) {
    const server = "kraka";
    handshake ??= mcp(server, {
      id: ++rpc,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "fixture-cli", version },
      },
    }).then(() => mcp(server, { method: "notifications/initialized" }));
    await handshake;
    const reply = wire(
      await mcp(server, {
        id: ++rpc,
        method: "tools/call",
        params: { name: detail.name, arguments: detail.arguments },
      }),
    );
    const response = wire(wire(reply.mcp_response).result ?? wire(reply.mcp_response).error);
    send(
      "toolResult",
      text(wire(detail.arguments).commandId),
      response.structuredContent ?? response,
    );
  }

  socket.onmessage = (event) => {
    const msg = wire(JSON.parse(String(event.data)));
    if (msg.kind !== "command" || msg.session !== session) return;
    const detail = msg.detail === null || msg.detail === undefined ? {} : wire(msg.detail);
    const target = (id: unknown) => {
      const found = [...workflowTasks, ...members, claudeWorkflowIds.subtask].find(
        (item) => item.id === id,
      );
      if (!found) throw Error("Unknown fixture task");
      return found;
    };
    switch (msg.name) {
      case "stopped":
      case "completed":
        task("task_notification", target(detail.taskId), { status: msg.name });
        send("notified", text(detail.taskId), { status: msg.name });
        break;
      case "text":
        say(parent, "The parent round continues");
        send("text", parent);
        break;
      case "finish":
        if (held) finish(parent, "done");
        break;
      case "question":
        question?.();
        question = null;
        break;
      case "callTool":
        void callTool(detail).catch((error) => send("toolFailed", String(error)));
        break;
      case "commandResult": {
        const input = detail.action === "clear" ? clearing : compacting;
        write(
          frame({
            type: "result",
            subtype: detail.error ? "error_during_execution" : "success",
            is_error: !!detail.error,
            local_command: detail.action ?? "compact",
            ...(detail.error ? { errors: ["The command could not finish"] } : { result: "" }),
            ...(input ? { user_message_uuid: input } : {}),
          }),
        );
        break;
      }
      case "boundary": {
        const key = text(detail.key ?? detail.trigger ?? "manual");
        const row =
          repeats.get(key) ??
          frame({
            type: "system",
            subtype: "compact_boundary",
            compact_metadata: { trigger: detail.trigger ?? "manual", pre_tokens: 4200 },
            ...(typeof detail.summary === "string" ? { summary: detail.summary } : {}),
            ...(detail.foreign
              ? { user_message_uuid: crypto.randomUUID() }
              : compacting && detail.trigger !== "auto"
                ? { user_message_uuid: compacting }
                : {}),
          });
        repeats.set(key, row);
        write(row);
        send("boundary", key);
        break;
      }
      case "reset": {
        const next = text(detail.newId ?? crypto.randomUUID());
        write(
          frame({
            type: "conversation_reset",
            new_conversation_id: next,
            trigger: "clear",
            timestamp: new Date().toISOString(),
            ...(detail.foreign
              ? { user_message_uuid: crypto.randomUUID() }
              : clearing
                ? { user_message_uuid: clearing }
                : {}),
          }),
        );
        send("reset", next);
        // The old record keeps its identity. Later entries belong to the new conversation.
        if (!detail.foreign) {
          session = next;
          leaf = null;
        }
        break;
      }
      default:
        throw Error("Unknown fixture command " + String(msg.name));
    }
  };

  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const row = wire(JSON.parse(line));
      if (row.type === "control_response") {
        const envelope = wire(row.response),
          waiter = outstanding.get(text(envelope.request_id));
        if (envelope.request_id === questionRequest) {
          // The answer to the structured question returns on the original callback.
          send("answer", questionRequest, envelope.response ?? null);
          say(parent, "Thanks for the answer");
          continue;
        }
        outstanding.delete(text(envelope.request_id));
        if (envelope.subtype === "success") waiter?.resolve(envelope.response ?? {});
        else waiter?.reject(Error(String(envelope.error)));
        continue;
      }
      if (row.type === "control_request") {
        const req = wire(row.request);
        const reply = (response: object) =>
          write({
            type: "control_response",
            response: { subtype: "success", request_id: row.request_id, response },
          });
        switch (req.subtype) {
          case "initialize":
            reply({
              commands:
                process.env.KRAKA_CLAUDE_COMMANDS === "none"
                  ? []
                  : ["compact", "clear"].map((name) => ({
                      name,
                      description: "Fixture /" + name,
                      argumentHint: "",
                    })),
              agents: [],
              models: [
                {
                  value: "claude-sonnet-4-6",
                  displayName: "Fixture model",
                  description: "Recorded CLI peer",
                  supportsEffort: true,
                  supportedEffortLevels: ["low", "medium", "high"],
                },
              ],
              output_style: "default",
              available_output_styles: ["default"],
              account: { tokenSource: "fixture", email: "fake-user@example.invalid" },
            });
            break;
          case "mcp_set_servers":
            send("tools", session, Object.keys(wire(req.servers)));
            reply({ added: Object.keys(wire(req.servers)), removed: [], errors: {} });
            break;
          case "stop_task":
            send("stopReceived", text(req.task_id), { run: runOf(req.task_id) });
            reply({});
            break;
          case "interrupt":
            send("interrupt", parent);
            reply({ still_queued: [] });
            break;
          case "set_permission_mode":
            send("permission", text(req.mode));
            // An older CLI answers without naming the mode now in effect.
            reply(process.env.KRAKA_CLAUDE_PERMISSION === "silent" ? {} : { mode: req.mode });
            break;
          case "set_model":
            send("model", text(req.model));
            reply({});
            break;
          case "apply_flag_settings":
            send("flags", session, req.settings);
            reply({});
            break;
          case "get_usage": {
            const window = (utilization: number, resets_at: string) => ({ utilization, resets_at });
            const subscribed = process.env.KRAKA_CLAUDE_PLAN === "subscription";
            send("usage", session);
            reply({
              session: {
                total_cost_usd: 0,
                total_api_duration_ms: 0,
                total_duration_ms: 0,
                total_lines_added: 0,
                total_lines_removed: 0,
                model_usage: {},
              },
              subscription_type: subscribed ? "max" : null,
              rate_limits_available: subscribed,
              rate_limits: subscribed
                ? {
                    five_hour: window(42, "2026-01-01T05:00:00.000Z"),
                    seven_day: window(7.5, "2026-01-07T00:00:00.000Z"),
                  }
                : null,
              behaviors: null,
            });
            break;
          }
          case "rewind_files":
            send("rewindFiles", text(req.user_message_id));
            reply({ canRewind: true, filesChanged: [], insertions: 0, deletions: 0 });
            break;
          default:
            throw Error("Unexpected control request " + String(req.subtype));
        }
        continue;
      }
      if (row.type !== "user") {
        if (row.type !== "keep_alive") throw Error("Unexpected SDK input " + String(row.type));
        continue;
      }
      const input = text(row.uuid),
        body = wire(row.message).content;
      // What arrived, block by block, without the bytes themselves.
      const blocks = (Array.isArray(body) ? body : [{ type: "text", text: body }]).map((raw) => {
        const block = wire(raw);
        if (block.type !== "image") return { type: block.type, text: block.text };
        const source = wire(block.source);
        return {
          type: "image",
          mediaType: source.media_type,
          digest: new Bun.CryptoHasher("sha256")
            .update(Buffer.from(text(source.data), "base64"))
            .digest("hex"),
        };
      });
      const content = blocks.map((block) => ("text" in block ? String(block.text) : "")).join("\n");
      const detail = { blocks, priority: row.priority ?? null };
      if (held && !content.startsWith("/")) {
        // A message during the running round. The next reply lists it only when it was inserted.
        if (row.priority === "next") {
          send("steer", input, detail);
          write(
            frame({
              type: "assistant",
              parent_tool_use_id: null,
              message: {
                id: "msg_" + input.slice(-8),
                type: "message",
                role: "assistant",
                model: "claude-sonnet-4-6",
                content: [{ type: "text", text: "Taking that into account", citations: null }],
              },
              user_message_uuid: parent,
              user_message_uuids: [parent, input],
            }),
          );
        } else send("queued", input, detail);
        continue;
      }
      if (content.startsWith("/compact")) {
        compacting = input;
        init(input);
        send("compact", input, { text: content });
        continue;
      }
      if (content === "/clear") {
        clearing = input;
        init(input);
        send("clear", input);
        continue;
      }
      parent = input;
      terminal = false;
      send("input", input, detail);
      init(input);
      record("user", input, content);
      if (scenario === "workflow") {
        startWorkflows(input);
        continue;
      }
      if (content.includes("[limit]") || content.includes("[auth]")) {
        // A failed round, with the evidence that tells an account limit from a rejected login.
        const limited = content.includes("[limit]");
        if (limited)
          write(
            frame({
              type: "rate_limit_event",
              rate_limit_info: { status: "rejected", resetsAt: 1767229200 },
            }),
          );
        terminal = true;
        write(
          frame({
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            errors: [limited ? "Usage limit reached" : "Invalid credentials"],
            ...(limited ? {} : { error: "authentication_failed", api_error_status: 401 }),
            ...answered(input),
          }),
        );
        send("terminal", input);
        continue;
      }
      if (content.includes("[think]"))
        assistant(input, [
          { type: "thinking", thinking: "Weighing two outlines", signature: "fake-signature" },
        ]);
      if (content.includes("[plan]")) {
        assistant(input, [
          {
            type: "tool_use",
            id: "toolu_plan_one",
            name: "TodoWrite",
            input: {
              todos: [
                { content: "Draft the outline", status: "completed", activeForm: "Drafting" },
                { content: "Review the notes", status: "in_progress", activeForm: "Reviewing" },
                { content: "Publish", status: "pending", activeForm: "Publishing" },
              ],
            },
          },
        ]);
        write(
          frame({
            type: "user",
            parent_tool_use_id: null,
            message: {
              role: "user",
              content: [
                {
                  type: "tool_result",
                  tool_use_id: "toolu_plan_one",
                  content: "Todos have been modified successfully",
                  is_error: false,
                },
              ],
            },
            ...answered(input),
          }),
        );
      }
      say(input, "Reply to: " + content);
      if (content.includes("[ask]")) {
        const asked = {
          questions: [
            {
              question: "Which tone should the notes take?",
              header: "Tone",
              options: [
                { label: "Formal", description: "For the release page" },
                { label: "Casual", description: "For the team channel" },
              ],
              multiSelect: false,
            },
          ],
        };
        assistant(input, [
          { type: "tool_use", id: "toolu_question_one", name: "AskUserQuestion", input: asked },
        ]);
        // The permission request follows on command, once the adapter has read this tool call.
        question = () => {
          write({
            type: "control_request",
            request_id: questionRequest,
            request: {
              subtype: "can_use_tool",
              tool_name: "AskUserQuestion",
              input: asked,
              tool_use_id: "toolu_question_one",
            },
          });
          send("request", questionRequest);
        };
        send("asked", input);
      }
      if (content.includes("[hold]")) {
        held = true;
        send("ready", input);
      } else finish(input, "Reply to: " + content);
    }
  } finally {
    // Every conversation this process spoke for reports the end of its input.
    for (const id of used)
      socket.send(JSON.stringify({ kind: "eof", key: id, session: id, detail: null }));
    lines.close();
  }
  function runOf(id: unknown) {
    const found = workflowTasks.find((item) => item.id === id);
    return found ? found.run : null;
  }
}
