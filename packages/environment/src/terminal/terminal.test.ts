import { test, expect } from "bun:test";
import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  EnvironmentSessionIdSchema,
  PrincipalIdSchema,
  REQUEST_METHODS,
  TerminalControlSchema,
  SubscriptionIdSchema,
  TerminalAddressSchema,
  TerminalGenerationSchema,
  TerminalOffsetSchema,
  TerminalSessionSchema,
  type CommandReceipt,
  type PermissionItem,
  type TerminalAddress,
  type TerminalGrid,
  type TerminalSession,
} from "@kraka/protocol";
import {
  updateTerminalViewers,
  acceptsTerminalInput,
  effectiveTerminalSize,
  startTerminal,
  terminalGap,
  transitionTerminal,
  type TerminalEvent,
} from "./terminal";
import {
  TerminalInputWriter,
  type TerminalInputEvent,
  type TerminalInputJournal,
} from "./terminal-input";
const addr = v.parse(TerminalAddressSchema, {
  terminalId: "terminal",
  threadId: "thread",
  generation: "1",
});
const viewer = { ...addr, subscriptionId: v.parse(SubscriptionIdSchema, "viewer") };
const pos = (s: string) => v.parse(TerminalOffsetSchema, s);
const grid = { cols: 80, rows: 24 };

test("a lagging viewer receives the exact missing bytes", () => {
  expect(
    terminalGap(viewer, pos("9007199254740993"), pos("9007199254741002"), pos("9007199254741100")),
  ).toMatchObject({
    ...viewer,
    kind: "terminal.gap",
    from: "9007199254740993",
    to: "9007199254741002",
    missingBytes: "9",
    head: "9007199254741100",
  });
  expect(terminalGap(viewer, pos("20"), pos("20"), pos("20"))).toBeNull();
});
test("recomputes columns and rows independently after the narrow or short viewer detaches", () => {
  const narrow = { cols: 60, rows: 50 },
    short = { cols: 120, rows: 20 };
  expect(effectiveTerminalSize([narrow, short], grid)).toEqual({ cols: 60, rows: 20 });
  expect(effectiveTerminalSize([short], grid)).toEqual(short);
  expect(effectiveTerminalSize([narrow], grid)).toEqual(narrow);
  expect(effectiveTerminalSize([], grid)).toEqual(grid);
  const second = v.parse(SubscriptionIdSchema, "other");
  const joined = updateTerminalViewers(new Map([[viewer.subscriptionId, narrow]]), grid, {
    kind: "attach",
    viewer: second,
    grid: short,
  });
  expect(joined.grid).toEqual({ cols: 60, rows: 20 });
  const left = updateTerminalViewers(joined.viewers, grid, { kind: "detach", viewer: second });
  expect(left.grid).toEqual(narrow);
  expect(
    updateTerminalViewers(left.viewers, grid, { kind: "resize", viewer: second, grid: short }).grid,
  ).toEqual(narrow);
});

test("after environment restart the old shell is gone and its history ends where the new shell starts a separate log", () => {
  let s = startTerminal(addr, grid);
  const step = (event: TerminalEvent) => {
    const r = transitionTerminal(s, event);
    if (r.kind === "rejected") throw new Error(r.reason);
    s = r.value;
  };
  step({ generation: addr.generation, kind: "started", process: { pid: 30, startedAt: 100 } });
  step({ generation: addr.generation, kind: "outputCommitted", from: pos("0"), to: pos("17") });
  step({ generation: addr.generation, kind: "processGone" });
  expect(s).toMatchObject({ kind: "lost", head: "17", reason: "environmentRestart" });
  const next = v.parse(TerminalGenerationSchema, "2");
  step({ generation: addr.generation, kind: "replace", nextGeneration: next, grid });
  step({ generation: next, kind: "started", process: { pid: 30, startedAt: 200 } });
  expect(v.parse(TerminalSessionSchema, s)).toMatchObject({
    kind: "running",
    generation: "2",
    head: "0",
    process: { startedAt: 200 },
    previous: {
      generation: "1",
      head: "17",
      process: { startedAt: 100 },
      reason: "environmentRestart",
    },
  });
  expect(
    transitionTerminal(s, {
      kind: "outputCommitted",
      generation: addr.generation,
      from: pos("0"),
      to: pos("1"),
    }).kind,
  ).toBe("rejected");
  expect(REQUEST_METHODS.writeTerminal.permission).toBe("term.input");
  expect(REQUEST_METHODS.attachTerminal.permission).toBe("term.view");
});

test("read permission alone or a stale control grant cannot submit terminal input", () => {
  const session = v.parse(TerminalSessionSchema, {
    ...addr,
    head: "0",
    previous: null,
    kind: "running",
    process: { pid: 10, startedAt: 123 },
    grid,
  });
  const control = v.parse(TerminalControlSchema, {
    ...viewer,
    environmentSessionId: "signed-session",
    lease: "grant",
  });
  expect(
    acceptsTerminalInput(
      session,
      control.environmentSessionId,
      new Set(["term.view"]),
      control,
      control,
    ),
  ).toBe(false);
  expect(
    acceptsTerminalInput(
      session,
      control.environmentSessionId,
      new Set(["term.input"]),
      control,
      control,
    ),
  ).toBe(true);
  expect(
    acceptsTerminalInput(session, control.environmentSessionId, new Set(["term.input"]), control, {
      ...control,
      generation: v.parse(TerminalGenerationSchema, "2"),
    }),
  ).toBe(false);
  expect(
    acceptsTerminalInput(
      session,
      control.environmentSessionId,
      new Set(["term.input"]),
      null,
      control,
    ),
  ).toBe(false);
});

test("an orderly environment shutdown can also replace its shell without erasing the previous generation", () => {
  const start = startTerminal(addr, grid);
  const closed = transitionTerminal(start, {
    generation: addr.generation,
    kind: "exit",
    code: null,
    signal: null,
    reason: "environmentStopped",
  });
  if (closed.kind !== "ok") throw new Error(closed.reason);
  const next = v.parse(TerminalGenerationSchema, "2");
  expect(
    transitionTerminal(closed.value, {
      generation: addr.generation,
      kind: "replace",
      nextGeneration: next,
      grid,
    }),
  ).toMatchObject({
    kind: "ok",
    value: { kind: "starting", generation: "2", previous: { generation: "1", head: "0" } },
  });
});

const command = (id: string) => v.parse(CommandIdSchema, id);
const subscription = (id: string) => v.parse(SubscriptionIdSchema, id);
/** One shell generation with an in-memory ledger and a PTY that records its native calls. */
function shell(open: TerminalGrid = { cols: 120, rows: 24 }, address: TerminalAddress = addr) {
  let session: TerminalSession = v.parse(TerminalSessionSchema, {
    ...address,
    head: "0",
    previous: null,
    kind: "running",
    process: { pid: 10, startedAt: 123 },
    grid: open,
  });
  const ledger = new Map<string, { intent: string; receipt: CommandReceipt }>();
  const journal: TerminalInputJournal & { failSettle: boolean } = {
    failSettle: false,
    session: (a) =>
      a.terminalId === session.terminalId && a.generation === session.generation ? session : null,
    transition(_, event) {
      const next = transitionTerminal(session, event);
      if (next.kind !== "ok") throw Error(next.reason);
      session = next.value;
      return session;
    },
    receipt: (actor, id) => ledger.get(actor + "/" + id) ?? null,
    reserve(actor, id, intent, receipt) {
      if (ledger.has(actor + "/" + id)) throw Error("Duplicate reservation");
      ledger.set(actor + "/" + id, { intent, receipt });
    },
    settle(actor, id, receipt) {
      if (this.failSettle) throw Error("Interrupted before the outcome was stored");
      const row = ledger.get(actor + "/" + id);
      if (!row) throw Error("Missing reservation");
      row.receipt = receipt;
    },
  };
  return { journal, ledger, ...generation(journal, open, address) };
}
function generation(journal: TerminalInputJournal, open: TerminalGrid, address: TerminalAddress) {
  const events: TerminalInputEvent[] = [];
  const pty = {
    closed: false,
    written: [] as string[],
    sizes: [] as TerminalGrid[],
    failResize: false,
    failWrite: false,
    write(bytes: Uint8Array) {
      if (this.failWrite) throw Error("PTY write failed");
      this.written.push(Buffer.from(bytes).toString());
      return bytes.length;
    },
    resize(cols: number, rows: number) {
      if (this.failResize) throw Error("PTY resize failed");
      this.sizes.push({ cols, rows });
    },
  };
  const writer = new TerminalInputWriter(address, open, (e) => events.push(e));
  function device(name: string, permissions: PermissionItem[]) {
    const rights = new Set(permissions);
    const viewer = {
      actor: {
        id: v.parse(PrincipalIdSchema, name),
        environmentId: v.parse(EnvironmentIdSchema, "environment"),
        allows: (permission: PermissionItem) => rights.has(permission),
      },
      environmentSessionId: v.parse(EnvironmentSessionIdSchema, name + "-session"),
      subscriptionId: subscription(name + "-viewer"),
      address,
      journal,
      pty,
    };
    return {
      rights,
      viewer,
      attach: (grid: TerminalGrid) => writer.attach({ ...viewer, grid }),
      detach: () => writer.detach(viewer),
      control: (id: string) => writer.requestControl({ ...viewer, commandId: command(id) }),
      resize: (id: string, grid: TerminalGrid) =>
        writer.resize({ ...viewer, commandId: command(id), grid }),
      write: (id: string, lease: string, text: string, at: TerminalAddress = address) =>
        writer.writeKeys({
          ...viewer,
          address: at,
          commandId: command(id),
          lease: command(lease),
          bytes: Buffer.from(text),
        }),
    };
  }
  return { writer, pty, events, device };
}
const all: PermissionItem[] = ["thread.view", "term.view", "term.input"];
const outcome = (r: CommandReceipt) =>
  r.kind === "accepted" && r.result.kind === "terminalInput" ? r.result.receipt.outcome : r;

test("only one of two concurrent controllers acquires the lease", async () => {
  const s = shell();
  const desk = s.device("desk", all),
    phone = s.device("phone", all);
  await Promise.all([desk.attach(grid), phone.attach(grid)]);
  const [first, second] = await Promise.all([desk.control("lease-a"), phone.control("lease-b")]);
  expect(first).toMatchObject({
    kind: "accepted",
    result: {
      kind: "terminalControl",
      control: {
        ...addr,
        subscriptionId: "desk-viewer",
        environmentSessionId: "desk-session",
        lease: "lease-a",
      },
    },
  });
  expect(second).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
  expect(await desk.control("lease-a")).toEqual(first);
  expect(outcome(await phone.write("w1", "lease-a", "x"))).toMatchObject({
    failure: { kind: "invalidState" },
  });
  expect(outcome(await desk.write("w2", "lease-a", "one\r"))).toBe("confirmed");
  await desk.detach();
  expect(await phone.control("lease-c")).toMatchObject({
    kind: "accepted",
    result: { control: { subscriptionId: "phone-viewer", lease: "lease-c" } },
  });
  expect(outcome(await desk.write("w3", "lease-a", "late"))).toMatchObject({
    failure: { kind: "invalidState" },
  });
  expect(s.pty.written).toEqual(["one\r"]);
});

test("the last detach preserves the actual size", async () => {
  const s = shell({ cols: 120, rows: 24 });
  const desk = s.device("desk", all),
    phone = s.device("phone", ["thread.view", "term.view"]);
  await desk.attach({ cols: 120, rows: 24 });
  expect(s.pty.sizes).toEqual([]);
  await phone.attach({ cols: 80, rows: 40 });
  expect(s.pty.sizes).toEqual([{ cols: 80, rows: 24 }]);
  expect(await phone.resize("grow", { cols: 100, rows: 30 })).toMatchObject({
    kind: "accepted",
    result: { kind: "terminalSession", session: { grid: { cols: 100, rows: 24 } } },
  });
  await phone.detach();
  await desk.detach();
  expect(s.pty.sizes).toEqual([
    { cols: 80, rows: 24 },
    { cols: 100, rows: 24 },
    { cols: 120, rows: 24 },
  ]);
  expect(s.journal.session(addr)).toMatchObject({ grid: { cols: 120, rows: 24 } });
  expect(
    s.events.flatMap((e) => (e.kind === "state" && "grid" in e.session ? [e.session.grid] : [])),
  ).toEqual(s.pty.sizes);
  expect(await phone.resize("late", { cols: 40, rows: 10 })).toMatchObject({
    kind: "rejected",
    failure: { kind: "invalidState" },
  });
  expect(s.pty.sizes).toHaveLength(3);
  expect(s.events.at(-1)).toMatchObject({ kind: "settled", commandId: "late", resizes: 3 });
});

test("replaying an uncertain command never enters the next shell", async () => {
  const s = shell();
  const desk = s.device("desk", all);
  await desk.attach(grid);
  await desk.control("lease");
  s.pty.failWrite = true;
  expect(outcome(await desk.write("broken", "lease", "001 lost\r"))).toBe("unknown");
  s.pty.failWrite = false;
  s.journal.failSettle = true;
  await expect(desk.write("interrupted", "lease", "002 maybe\r")).rejects.toThrow();
  s.journal.failSettle = false;
  expect(s.pty.written).toEqual(["002 maybe\r"]);
  s.writer.end();
  const next = { ...addr, generation: v.parse(TerminalGenerationSchema, "2") };
  s.journal.transition(addr, { generation: addr.generation, kind: "processGone" });
  s.journal.transition(addr, {
    generation: addr.generation,
    kind: "replace",
    nextGeneration: next.generation,
    grid,
  });
  s.journal.transition(next, {
    generation: next.generation,
    kind: "started",
    process: { pid: 11, startedAt: 456 },
  });
  const successor = generation(s.journal, grid, next);
  const again = successor.device("desk", all);
  await again.attach(grid);
  await again.control("next-lease");
  expect(outcome(await again.write("broken", "lease", "001 lost\r", addr))).toBe("unknown");
  expect(outcome(await again.write("interrupted", "lease", "002 maybe\r", addr))).toBe("unknown");
  expect(outcome(await again.write("interrupted", "next-lease", "002 maybe\r"))).toMatchObject({
    failure: { kind: "idConflict" },
  });
  expect(outcome(await again.write("stale", "lease", "003 old\r", addr))).toMatchObject({
    failure: { kind: "invalidState" },
  });
  expect(successor.pty.written).toEqual([]);
  expect(successor.events.at(-1)).toMatchObject({ kind: "settled", writes: 0, resizes: 0 });
  expect(JSON.stringify([...s.ledger.values()])).not.toContain("maybe");
});

test("revoked input permission refuses the write and frees the lease", async () => {
  const s = shell();
  const desk = s.device("desk", all),
    phone = s.device("phone", all);
  await Promise.all([desk.attach(grid), phone.attach(grid)]);
  await desk.control("lease");
  desk.rights.delete("term.input");
  expect(await desk.write("denied", "lease", "x")).toMatchObject({
    kind: "rejected",
    failure: {
      kind: "missingPermission",
      permission: "term.input",
      target: { kind: "thread", threadId: "thread" },
    },
  });
  expect(await phone.control("taken")).toMatchObject({ kind: "accepted" });
  desk.rights.add("term.input");
  expect(outcome(await desk.write("stale", "lease", "x"))).toMatchObject({
    failure: { kind: "invalidState" },
  });
  expect(s.pty.written).toEqual([]);
});

test("a failing resize leaves the previous actual grid visible", async () => {
  const s = shell({ cols: 120, rows: 24 });
  const desk = s.device("desk", all);
  s.pty.failResize = true;
  await desk.attach({ cols: 80, rows: 20 });
  expect(await desk.resize("smaller", { cols: 70, rows: 20 })).toMatchObject({
    kind: "accepted",
    result: { session: { grid: { cols: 120, rows: 24 } } },
  });
  expect(s.events.filter((e) => e.kind === "state")).toEqual([]);
  expect(s.events.at(-1)).toMatchObject({ kind: "settled", commandId: "smaller", resizes: 2 });
  s.pty.failResize = false;
  await desk.resize("retry", { cols: 70, rows: 20 });
  expect(s.pty.sizes).toEqual([{ cols: 70, rows: 20 }]);
  expect(s.journal.session(addr)).toMatchObject({ grid: { cols: 70, rows: 20 } });
});

test("a duplicate command ID shares one PTY handoff and a changed payload conflicts", async () => {
  const s = shell();
  const desk = s.device("desk", all);
  await desk.attach(grid);
  await desk.control("lease");
  const [first, retry] = await Promise.all([
    desk.write("line", "lease", "001 once\r"),
    desk.write("line", "lease", "001 once\r"),
  ]);
  expect(outcome(first)).toBe("confirmed");
  expect(retry).toEqual(first);
  expect(await desk.write("line", "lease", "001 twice\r")).toMatchObject({
    kind: "rejected",
    failure: { kind: "idConflict" },
  });
  expect(await desk.control("line")).toMatchObject({
    kind: "rejected",
    failure: { kind: "idConflict" },
  });
  expect(s.pty.written).toEqual(["001 once\r"]);
  expect(s.events.at(-1)).toMatchObject({ kind: "settled", writes: 1 });
});
