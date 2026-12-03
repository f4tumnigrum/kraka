export const threadId = "thread-one";

const root = (beganAt: number) => ({
  root: { sessionId: "native-session", id: "root-1", beganAt },
  receipt: null,
});

export const phases = {
  filed: (gate: "eligible" | "held" = "eligible") => ({ kind: "filed", gate }),
  working: (beganAt = 1_000) => ({ kind: "working", ...root(beganAt) }),
  finished: (beganAt = 1_000, endedAt = 9_000) => ({
    kind: "finished",
    ...root(beganAt),
    endedAt,
    captureId: "capture-1",
  }),
  limited: (beganAt = 1_000, endedAt = 4_000) => ({
    kind: "endedEarly",
    ...root(beganAt),
    endedAt,
    reason: "failed",
    failure: { kind: "usageLimit", message: "Usage limit reached" },
  }),
  uncertain: () => ({ kind: "uncertain", next: "inspectInput" }),
} as const;

export function threadChange(
  version: number,
  more: Readonly<Record<string, unknown>> = {},
  id = threadId,
): unknown {
  return {
    kind: "object.replace",
    object: {
      objectType: "thread",
      value: {
        id,
        projectId: "project",
        worktreeId: null,
        title: "First",
        lineage: { kind: "root" },
        version: String(version),
        ...more,
      },
    },
  };
}

export function messageChange(
  id: string,
  roundId: string | null,
  author: "person" | "executor",
  text: string,
  createdAt: number,
  more: Readonly<Record<string, unknown>> = {},
): unknown {
  return {
    kind: "object.replace",
    object: {
      objectType: "message",
      value: {
        id,
        threadId,
        roundId,
        author:
          author === "person" ? { kind: "person", id: "owner" } : { kind: "executor", id: "codex" },
        text,
        references: [],
        attachments: [],
        createdAt,
        version: "1",
        ...more,
      },
    },
  };
}

export function roundChange(
  id: string,
  place: number,
  phase: unknown,
  version = 1,
  more: Readonly<Record<string, unknown>> = {},
): unknown {
  return {
    kind: "object.replace",
    object: {
      objectType: "round",
      value: {
        id,
        threadId,
        messageId: `${id}-prompt`,
        place: String(place),
        attempt: { attemptId: `${id}-attempt`, deliveryId: `${id}-delivery`, phase },
        version: String(version),
        ...more,
      },
    },
  };
}

const source = {
  instanceId: "codex",
  nativeSessionId: "native-session",
  epoch: 1,
  eventId: "event",
  sourceId: "source",
};

export function toolChange(
  id: string,
  roundId: string,
  callId: string,
  createdAt: number,
  more: Readonly<Record<string, unknown>> = {},
): unknown {
  return {
    kind: "tool.activity",
    item: {
      kind: "toolActivity",
      id,
      threadId,
      source: { ...source, callId },
      assignment: {
        kind: "attempt",
        attemptId: `${roundId}-attempt`,
        relationship: { kind: "item", nativeItemId: callId },
      },
      phase: "ended",
      inputSummary: "cargo test",
      outputSummary: "ok",
      createdAt,
      createdPosition: String(createdAt),
      version: "1",
      ...more,
    },
  };
}

export function reasoningChange(
  id: string,
  roundId: string,
  itemId: string,
  text: string,
  state: "streaming" | "final",
  version = 1,
): unknown {
  return {
    kind: "timeline.reasoning",
    item: {
      kind: "reasoning",
      id,
      threadId,
      source: { ...source, itemId },
      assignment: {
        kind: "attempt",
        attemptId: `${roundId}-attempt`,
        relationship: { kind: "item", nativeItemId: itemId },
      },
      text,
      state,
      truncated: false,
      createdAt: 1_500,
      createdPosition: "15",
      version: String(version),
    },
  };
}

export const liveRoute = (subject: "approval" | "question" | "secret") => ({
  kind: "live",
  subject,
  sessionId: "native-session",
  requestId: `native-${subject}`,
  fallback: { kind: "expire" },
});

export const bodies = {
  approval: {
    kind: "approval",
    tool: "command",
    requestedTool: { id: "call-1", target: "rm -rf build" },
    choices: [
      { key: "once", scope: "once", allowsEdit: false },
      { key: "always", scope: "project", allowsEdit: false },
    ],
  },
  question: {
    kind: "question",
    questions: [{ key: "pick", text: "Which one?", choices: ["a", "b"] }],
  },
  secret: {
    kind: "secret",
    slot: "token",
    purpose: { kind: "toolOnce", tool: "lookup" },
  },
} as const;

export function todo(
  id: string,
  roundId: string,
  kind: keyof typeof bodies,
  owner = threadId,
): Readonly<Record<string, unknown>> {
  return {
    id,
    threadId: owner,
    roundId,
    body: bodies[kind],
    state: { kind: "open", route: liveRoute(kind) },
    version: "1",
  };
}

export function answeredTodo(
  id: string,
  roundId: string,
  kind: keyof typeof bodies,
): Readonly<Record<string, unknown>> {
  return {
    ...todo(id, roundId, kind),
    state: {
      kind: "answered",
      route: liveRoute(kind),
      answer: {
        authorId: "owner",
        at: 3_000,
        attemptId: `${roundId}-attempt`,
        deliveryId: "d9",
        content: { kind: "message", messageId: `${id}-reply` },
      },
      arrival: { kind: "recorded" },
      previousAttempts: [],
    },
    version: "2",
  };
}

export function todoChange(id: string, roundId: string, kind: keyof typeof bodies): unknown {
  return {
    kind: "object.replace",
    object: { objectType: "todoRequest", value: todo(id, roundId, kind) },
  };
}

export function contextChange(
  usedTokens: number,
  version = 1,
  windowSource: "reported" | "catalog" | "estimated" = "reported",
): unknown {
  return {
    kind: "thread.context",
    context: {
      threadId,
      instanceId: "codex",
      model: "gpt-5",
      usedTokens,
      windowTokens: windowSource === "estimated" ? 128_000 : 200_000,
      windowSource,
      autoCompactAt: 180_000,
      observedAt: 5,
      version: String(version),
    },
  };
}

export function childChange(
  taskId: string,
  childThreadId: string,
  state: unknown,
  version = 1,
): unknown {
  return {
    kind: "child.overview",
    overview: {
      taskId,
      parentThreadId: threadId,
      parentRoundId: "r1",
      childThreadId,
      title: `Child ${taskId}`,
      instruction: "Look into it",
      state,
      activity: { kind: "idle" },
      instanceId: "codex",
      model: { id: "gpt-5", options: {} },
      effectiveMode: "edits",
      checkout: "isolated",
      startedAt: 2_000,
      endedAt: null,
      deletedAt: null,
      createdPosition: String(10 + version),
      version: String(version),
    },
  };
}

export function descendantChange(
  childTaskId: string,
  holder: string,
  request: Readonly<Record<string, unknown>>,
  answerTarget: Readonly<Record<string, unknown>> | null = null,
): unknown {
  return {
    kind: "descendant.request",
    request: {
      ancestorThreadId: threadId,
      childTaskId,
      threadId: holder,
      title: "Grandchild",
      answerable: true,
      request,
      ...(answerTarget === null ? {} : { answerTarget }),
    },
  };
}

export function returnChange(taskId: string, parentMessageId: string): unknown {
  return {
    kind: "child.resultTransfer",
    transfer: {
      id: `transfer-${taskId}`,
      taskId,
      parentThreadId: threadId,
      parentRoundId: "r1",
      childThreadId: `child-${taskId}`,
      childRoundId: "child-round",
      result: "done",
      version: "1",
      state: { kind: "returned", parentMessageId, returnedAt: 3_000 },
    },
  };
}

export function operationChange(deliveryId: string, state: unknown, version = 1): unknown {
  return {
    kind: "context.operation",
    operation: { threadId, deliveryId, version: String(version), action: "compact", state },
  };
}
