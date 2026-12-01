import { expect, spyOn } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  decodeFrame,
  binarySource,
  ContentTransferIdSchema,
  FlowPeer,
  TerminalAddressSchema,
  TerminalAttachSchema,
  TerminalOffsetSchema,
  nextFrame,
  type FlowWindow,
  type TerminalOutput,
} from "@kraka/protocol";
import { TerminalLogStore } from "@kraka/environment";
import { terminalSchema } from "@kraka/environment/testing";
import { TerminalViewer } from "../../packages/daemon/src/terminal/terminal-viewer";
import { utf8 } from "../../packages/daemon/src/connection/flow-socket";
import fixture from "../../fixtures/scenarios/a-lagging-terminal-viewer-gets-an-exact-byte-gap.json";
import { parseScenario } from "./scenario";
export function exactGap() {
  const scenario = parseScenario(fixture),
    [large, , tail] = scenario.inputs;
  if (large?.event.kind !== "terminalOutput" || tail?.event.kind !== "terminalOutput")
    throw Error("Invalid byte fixture");
  const payload = Buffer.from(large.event.utf8.repeat(large.event.repetitions)),
    end = Buffer.from(tail.event.utf8.repeat(tail.event.repetitions));
  const dir = mkdtempSync(join(tmpdir(), "kraka-gap-")),
    db = new Database(":memory:");
  try {
    terminalSchema(db);
    const log = new TerminalLogStore(db, dir),
      a = v.parse(TerminalAddressSchema, {
        ...large.event.address,
        terminalId: crypto.randomUUID(),
      });
    const grid = { cols: 120, rows: 40 },
      off = (n: number) => v.parse(TerminalOffsetSchema, String(n));
    log.create(a, grid);
    log.transition(a, {
      kind: "started",
      process: { pid: 100, startedAt: 900 },
      generation: a.generation,
    });
    log.append(a, off(0), Buffer.from("pre\n"));
    const session = log.get(a)!;
    const viewers = scenario.clients.map((c) => {
      const conn = c.connections[0]!,
        sub = conn.subscriptions[0]!;
      if (sub.kind !== "terminal") throw Error("Invalid subscription");
      const manual = sub.flow.kind === "manual";
      const peer = new FlowPeer(
        conn.connectionId,
        { utf8, now: () => 0, write: () => 1 },
        { control() {}, data() {}, discarded() {} },
      );
      let priming = manual;
      if (manual) {
        const open = peer.send.open.bind(peer.send);
        const preface = binarySource({
          epoch: peer.epoch,
          streamId: 1,
          transferId: v.parse(ContentTransferIdSchema, "fixture-prefix"),
          length: 8192,
          utf8,
          read: (_, n) => new Uint8Array(n),
        });
        spyOn(peer.send, "open").mockImplementationOnce((id, pull, sent, dispose) =>
          open(
            id,
            (o, n) => (priming ? preface(o, n) : pull(o, n)),
            (f) => {
              if (!priming) sent?.(f);
            },
            dispose,
          ),
        );
      }
      const view = new TerminalViewer(
        v.parse(TerminalAttachSchema, {
          ...a,
          subscriptionId: sub.subscriptionId,
          after: sub.sentThrough,
          grid,
          streamId: 1,
        }),
        session,
        log,
        peer,
        () => {},
        () => {},
      );
      if (manual) {
        peer.pump();
        expect(peer.send.snapshot(1)).toMatchObject({
          sentBytes: 4096,
          limitBytes: 4096,
          consumedBytes: 0,
        });
        priming = false;
      }
      const gaps: unknown[] = [],
        parts: Buffer[] = [],
        ranges: TerminalOutput[] = [];
      let ack: ReturnType<typeof off> | null = null,
        remaining = 0;
      function drain() {
        let frame = nextFrame(peer.send, 0);
        while (frame) {
          const f = decodeFrame(frame.wire, utf8);
          peer.send.accepted(frame, 0);
          if (f.lane === "control" && f.message.kind === "terminal.gap") gaps.push(f.message);
          if (f.lane === "data") {
            if ("payload" in f) {
              parts.push(Buffer.from(f.payload));
              remaining -= f.payload.length;
            } else if (f.message.kind === "terminal.output") {
              ranges.push(f.message);
              remaining = Number(BigInt(f.message.to) - BigInt(f.message.from));
              ack = f.message.to;
            } else if (f.message.kind === "terminal.snapshot") {
              remaining = Number(BigInt(f.message.head) - BigInt(f.message.from));
              ack = f.message.head;
            }
            const sent = peer.send.snapshot(1)!.sentBytes;
            const w: FlowWindow = {
              lane: "window",
              epoch: peer.epoch,
              streamId: 1,
              consumedBytes: sent,
              limitBytes: sent + 4096,
            };
            if (!manual || !priming) peer.send.window(w, 0);
            if (remaining === 0 && ack !== null) {
              expect(view.ack(ack)).toBe(true);
              ack = null;
            }
          }
          frame = nextFrame(peer.send, 0);
        }
      }
      return { view, peer, parts, ranges, gaps, drain };
    });
    const [slow, fast] = viewers;
    if (!slow || !fast) throw Error("Expected two viewers");
    let pos = 4;
    for (let i = 0; i < payload.length; i += 16384) {
      const part = payload.subarray(i, i + 16384);
      const head = log.append(a, off(pos), part);
      pos += part.length;
      for (const viewer of viewers) {
        viewer.view.publish(part, head);
        viewer.drain();
      }
    }
    expect(slow.gaps).toMatchObject([
      { from: "4", to: "262152", missingBytes: "262148", head: "262152" },
    ]);
    expect(slow.parts).toHaveLength(0);
    const update = scenario.inputs[1]?.event;
    if (update?.kind !== "window") throw Error("Missing fixture window");
    expect(slow.peer.send.window(update.update, 0)).toBe("updated");
    slow.drain();
    const head = log.append(a, off(pos), end);
    for (const viewer of viewers) {
      viewer.view.publish(end, head);
      viewer.drain();
    }
    expect(slow.ranges).toMatchObject([{ from: "262152", to: "262155" }]);
    expect(Buffer.concat(slow.parts)).toEqual(end);
    expect(Buffer.concat(fast.parts)).toEqual(Buffer.concat([payload, end]));
    expect(fast.gaps).toEqual([]);
    for (const v of viewers) v.peer.close();
  } finally {
    db.close(true);
    rmSync(dir, { recursive: true, force: true });
  }
}
