import type { Handler } from "./context";

/** Both reads filter by the caller's current thread rights and are withheld once those change. */
export const threadSearch: Handler<"thread.search" | "thread.locateHit"> = (m, c) => {
  const { commandId } = m;
  const rejected = (kind: "notFound" | "cursorExpired" | "invalidState") =>
    ({ kind: "rejected", commandId, failure: { kind } }) as const;
  const generation = c.visibility();
  const access = {
    actor: c.principal.id,
    visibility: generation,
    canRead: (threadId: Parameters<typeof c.allows>[0]) => c.allows(threadId, "thread.view"),
  };
  if (m.method === "thread.search") {
    const { query, continuation } = m.payload;
    const result = c.store.services.search.search({ ...access, query, continuation });
    if (result.kind !== "page") return rejected(result.kind);
    c.disclose(
      { kind: "accepted", commandId, result: { kind: "threadSearch", page: result.page } },
      () =>
        generation === c.visibility() &&
        (query.kind !== "timeline" || c.allows(query.threadId, "thread.view")),
    );
  } else {
    const { locator } = m.payload;
    if (locator.environmentId !== m.environmentId) return rejected("invalidState");
    if (!c.allows(locator.viewingThreadId, "thread.view")) return rejected("notFound");
    const location = c.store.services.search.locate({
      ...access,
      locator,
      shape: {
        timelineItems: c.session.features.includes("timelineItems"),
        directoryDiff: c.session.features.includes("directoryDiff"),
        protocolMinor: c.session.protocolVersion.minor,
      },
    });
    c.disclose(
      { kind: "accepted", commandId, result: { kind: "threadHitLocated", location } },
      () =>
        generation === c.visibility() &&
        c.allows(locator.viewingThreadId, "thread.view") &&
        c.allows(locator.sourceThreadId, "thread.view"),
    );
  }
  c.wake();
};
