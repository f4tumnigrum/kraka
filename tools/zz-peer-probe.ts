import * as v from "valibot";
import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  BrowserProfileIdSchema,
  EnvironmentGenerationSchema,
  EnvironmentIdSchema,
  PreviewHostSchema,
  ThreadIdSchema,
} from "@kraka/protocol";
import { DevelopmentPreviews, navigatePreview } from "@kraka/environment";
import { PreviewHostManager } from "../packages/daemon/src/preview-host";

const [
  modesArg = "closeOnAccept,readThenClose,bytesOnAccept,bytesAfterRequest,hold",
  runsArg = "5",
  timeoutArg = "10000",
  lingerArg = "0",
] = process.argv.slice(2);
const log: string[] = [];
let t0 = performance.now();
const stamp = () => (performance.now() - t0).toFixed(0).padStart(6);
const Real = globalThis.WebSocket;
class Tapped extends Real {
  constructor(url: string | URL) {
    super(url);
    this.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      const m = JSON.parse(event.data);
      if (m.method) {
        const p = m.params ?? {};
        const detail = p.errorText ?? p.request?.url ?? p.url ?? p.frame?.url ?? "";
        if (
          !/^(Network\.(dataReceived|responseReceivedExtraInfo|requestWillBeSentExtraInfo|policyUpdated)|Page\.(lifecycleEvent|domContentEventFired))/.test(
            m.method,
          )
        )
          log.push(
            `${stamp()} < ${m.method} ${p.resourceType ?? ""} ${detail}${p.canceled ? " canceled" : ""}`,
          );
      } else if (m.result?.errorText || m.error)
        log.push(`${stamp()} < #${m.id} ${m.result?.errorText ?? JSON.stringify(m.error)}`);
      else log.push(`${stamp()} < #${m.id} ok`);
    });
  }
  override send(data: string) {
    const m = JSON.parse(data);
    log.push(`${stamp()} > #${m.id} ${m.method}`);
    super.send(data);
  }
}
globalThis.WebSocket = Tapped as typeof WebSocket;

const dir = await mkdtemp(join(tmpdir(), "kraka-peer-probe-"));
const host = v.parse(PreviewHostSchema, { kind: "environmentBrowser" });
const previews = new DevelopmentPreviews(
  v.parse(EnvironmentIdSchema, "e"),
  v.parse(EnvironmentGenerationSchema, crypto.randomUUID()),
);
const manager = new PreviewHostManager(
  dir,
  (h, g, r, p) => previews.registerHost(h, g, r, p),
  (h, g, p) => previews.removeHost(h, g, p),
);
const profileId = v.parse(BrowserProfileIdSchema, "default");
const runtime = manager.runtime(host, profileId)!;
const generation = previews.hostGeneration(host, profileId)!;
const profile = { environmentId: previews.environmentId, host, profileId };
const summary: Record<string, Record<string, number>> = {};
try {
  for (const mode of modesArg.split(",")) {
    for (let run = 0; run < Number(runsArg); run++) {
      let accepted = 0;
      const sockets = new Set<Socket>();
      const server = createServer((socket) => {
        accepted++;
        sockets.add(socket);
        socket.on("error", () => {});
        socket.on("close", () => sockets.delete(socket));
        const garbage = Buffer.from([0x00, 0x01, 0x02, 0x6b, 0x72, 0x0a]);
        if (mode === "closeOnAccept") socket.end();
        else if (mode === "bytesOnAccept") socket.end(garbage);
        else if (mode === "hold") socket.on("data", () => {});
        else {
          let head = "";
          socket.on("data", (chunk) => {
            head += chunk.toString("latin1");
            if (!head.includes("\r\n\r\n")) return;
            if (mode === "readThenClose") socket.end();
            else socket.end(garbage);
          });
        }
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as { port: number }).port;
      const tab = previews.create({
        threadId: v.parse(ThreadIdSchema, "t"),
        host,
        hostGeneration: generation,
        profile,
        owner: { kind: "unclaimed" },
        title: "x",
        service: null,
      });
      await runtime.open({ address: tab.address, profile });
      log.length = 0;
      t0 = performance.now();
      const result = await navigatePreview({
        previews,
        address: tab.address,
        controlEpoch: tab.control.epoch,
        requestedUrl: `http://127.0.0.1:${port}/`,
        timeoutMs: Number(timeoutArg),
        recheckService: async () => null,
      });
      const elapsed = performance.now() - t0;
      const nav = "snapshot" in result ? result.snapshot.navigation : null;
      const reason = nav?.kind === "loadFailed" ? nav.reason : (nav?.kind ?? result.kind);
      const errors = [
        ...new Set(log.filter((l) => /ERR_/.test(l)).map((l) => /ERR_[A-Z_]+/.exec(l)![0])),
      ].join("+");
      if (Number(lingerArg)) await Bun.sleep(Number(lingerArg));
      const key = `${reason} ${errors || "-"} accepted=${accepted} paused=${log.filter((l) => l.includes("Fetch.requestPaused")).length}`;
      (summary[mode] ??= {})[key] = ((summary[mode] ?? {})[key] ?? 0) + 1;
      console.log(
        `${mode.padEnd(18)} run ${run} -> ${reason.padEnd(8)} ${elapsed.toFixed(0).padStart(6)} ms  ${errors} accepted=${accepted}`,
      );
      if (process.env.PROBE_TRACE || (mode !== "hold" && reason !== "network"))
        console.log(log.map((l) => "    " + l).join("\n"));
      await previews.close(tab.address);
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }
} finally {
  await manager.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(JSON.stringify(summary, null, 1));
