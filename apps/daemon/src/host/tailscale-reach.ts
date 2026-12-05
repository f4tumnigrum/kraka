import { existsSync } from "node:fs";
import {
  deniedServe,
  funnelOpen,
  missingPrerequisites,
  parseServeConfig,
  parseTailscaleStatus,
  parseTailscaleVersion,
  planServe,
  serveArguments,
  servedByUs,
  TAILSCALE_SERVE,
  tailscaleOrigin,
  type AccessStore,
  type HostSettings,
} from "@kraka/environment";
import type { TailscaleMissing, TailscaleState } from "@kraka/protocol";

export type TailscaleRun = { code: number; stdout: string; stderr: string };
export type TailscaleRunner = (args: readonly string[]) => Promise<TailscaleRun>;
export type ReachDoor = { origin: string; port: number; close(): Promise<void> };

export function locateTailscale(
  platform: NodeJS.Platform = process.platform,
  path: string | undefined = process.env.PATH,
  exists: (file: string) => boolean = existsSync,
): string | null {
  const found = Bun.which("tailscale", { PATH: path ?? "" });
  if (found) return found;
  const installed =
    platform === "darwin"
      ? [
          "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
          "/usr/local/bin/tailscale",
          "/opt/homebrew/bin/tailscale",
        ]
      : platform === "win32"
        ? ["C:\\Program Files\\Tailscale\\tailscale.exe"]
        : ["/usr/bin/tailscale", "/usr/local/bin/tailscale", "/usr/sbin/tailscale"];
  return installed.find((file) => exists(file)) ?? null;
}

export function commandRunner(
  binary: string,
  timeoutMs: number = TAILSCALE_SERVE.commandMs,
): TailscaleRunner {
  return async (args) => {
    const child = Bun.spawn([binary, ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, TAILSCALE_BE_CLI: "1" },
    });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    try {
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { code, stdout: stdout.slice(0, 1 << 20), stderr: stderr.slice(0, 4096) };
    } finally {
      clearTimeout(timer);
    }
  };
}

const failed = (prerequisite: TailscaleMissing["prerequisite"], detail: string, nextStep: string) =>
  ({ prerequisite, detail: detail.slice(0, 300), nextStep }) satisfies TailscaleMissing;
const permission = failed(
  "servePermission",
  "Tailscale refused to change Serve for this user.",
  "Allow this user to manage Tailscale Serve (on Linux: sudo tailscale set --operator=$USER).",
);

export class TailscaleReach {
  private state: TailscaleState = {
    enabled: false,
    phase: "off",
    version: null,
    dnsName: null,
    origin: null,
    missing: [],
    checkedAt: null,
  };
  private door: ReachDoor | null = null;
  private changes = 0;
  private turn: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  constructor(
    private readonly input: {
      store: AccessStore;
      locate: () => string | null;
      runner: (binary: string) => TailscaleRunner;
      openDoor: (origin: string) => Promise<ReachDoor>;
      now?: () => number;
    },
  ) {
    this.state = { ...this.state, enabled: input.store.hostSettings().tailscaleReach };
  }
  revision() {
    return this.changes;
  }
  current() {
    return this.state;
  }
  origin() {
    return this.state.phase === "serving" ? this.state.origin : null;
  }
  refresh() {
    const next = this.turn.then(() => (this.closed ? undefined : this.reconcile()));
    this.turn = next.catch(() => {});
    return next.then(
      () => this.state,
      (error: unknown) => {
        this.publish({
          ...this.state,
          phase: "failed",
          missing: [
            failed(
              "daemon",
              error instanceof Error ? error.message : "Tailscale could not be checked.",
              "Try again after Tailscale is running.",
            ),
          ],
        });
        return this.state;
      },
    );
  }
  setEnabled(enabled: boolean) {
    this.input.store.saveHostSettings({ tailscaleReach: enabled });
    return this.refresh();
  }
  start(intervalMs: number = TAILSCALE_SERVE.repairMs) {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref();
  }
  async close() {
    if (this.timer) clearInterval(this.timer);
    await this.turn;
    this.closed = true;
    const binary = this.input.locate();
    await this.withdraw(binary ? this.input.runner(binary) : null, this.input.store.hostSettings());
  }
  private publish(next: TailscaleState) {
    const before = JSON.stringify({ ...this.state, checkedAt: null });
    this.state = next;
    if (JSON.stringify({ ...next, checkedAt: null }) !== before) this.changes++;
  }
  private async closeDoor() {
    const door = this.door;
    this.door = null;
    await door?.close();
  }
  private async withdraw(run: TailscaleRunner | null, settings: HostSettings) {
    await this.closeDoor();
    const served = settings.served;
    if (!served || !run) return;
    const read = await run(["serve", "status", "--json"]);
    const view = read.code === 0 ? parseServeConfig(read.stdout) : null;
    if (view && servedByUs(view, served)) {
      const off = await run(serveArguments(served.port, served.target, "off"));
      if (off.code !== 0) return;
    }
    if (view) this.input.store.saveHostSettings({ served: null });
  }
  private async reconcile() {
    const { store } = this.input;
    const now = (this.input.now ?? Date.now)();
    const settings = store.hostSettings();
    const binary = this.input.locate();
    const run = binary ? this.input.runner(binary) : null;
    let version: string | null = null;
    let status = null;
    if (run) {
      const named = await run(["version", "--json"]);
      version =
        named.code === 0
          ? parseTailscaleVersion(named.stdout)
          : parseTailscaleVersion((await run(["version"])).stdout);
      const read = await run(["status", "--json"]);
      status = parseTailscaleStatus(read.stdout);
    }
    const missing = missingPrerequisites({ binary: !!run, version, status });
    const base = {
      enabled: settings.tailscaleReach,
      version,
      dnsName: status?.dnsName ?? null,
      origin: null,
      checkedAt: now,
    };
    if (!settings.tailscaleReach) {
      await this.withdraw(run, settings);
      this.publish({ ...base, phase: "off", missing });
      return;
    }
    if (!run || missing.length || !status?.dnsName) {
      await this.closeDoor();
      this.publish({ ...base, phase: "unavailable", missing });
      return;
    }
    const dnsName = status.dnsName;
    if (settings.served && settings.served.dnsName !== dnsName) {
      const retired = tailscaleOrigin(settings.served.dnsName, settings.served.port);
      store.saveHostSettings({
        retiredOrigins: [...settings.retiredOrigins.filter((o) => o !== retired), retired].slice(
          -16,
        ),
      });
      await this.withdraw(run, settings);
      store.saveHostSettings({ served: null });
    }
    const previous = store.hostSettings().served;
    const read = await run(["serve", "status", "--json"]);
    if (read.code !== 0) {
      await this.closeDoor();
      this.publish({
        ...base,
        phase: deniedServe(read.stderr) ? "refused" : "failed",
        missing: [
          deniedServe(read.stderr)
            ? permission
            : failed("daemon", read.stderr || "tailscale serve status failed.", "Try again."),
        ],
      });
      return;
    }
    const view = parseServeConfig(read.stdout);
    if (!view) {
      await this.closeDoor();
      this.publish({
        ...base,
        phase: "failed",
        missing: [
          failed(
            "freePort",
            "The current Serve configuration could not be read, so it is left untouched.",
            "Check tailscale serve status.",
          ),
        ],
      });
      return;
    }
    const target = this.door ? `http://127.0.0.1:${this.door.port}` : "";
    const plan = planServe(view, dnsName, target, previous?.target ?? null);
    if (plan.kind === "conflict") {
      await this.closeDoor();
      this.publish({
        ...base,
        phase: "refused",
        missing: [
          failed(
            "freePort",
            plan.detail,
            "Free port 443 or 8443 in Tailscale Serve (tailscale serve status), then turn reach on again.",
          ),
        ],
      });
      return;
    }
    if (funnelOpen(view, dnsName, plan.port)) {
      await this.closeDoor();
      this.publish({
        ...base,
        phase: "refused",
        missing: [
          failed(
            "noFunnel",
            `Tailscale Funnel is on for port ${plan.port}, which would publish this computer to the internet.`,
            `Turn Funnel off for port ${plan.port} (tailscale funnel --https=${plan.port} off).`,
          ),
        ],
      });
      return;
    }
    const origin = tailscaleOrigin(dnsName, plan.port);
    if (this.door?.origin !== origin) {
      await this.closeDoor();
      this.door = await this.input.openDoor(origin);
    }
    const mapping = { dnsName, port: plan.port, target: `http://127.0.0.1:${this.door.port}` };
    if (!servedByUs(view, mapping)) {
      const applied = await run(serveArguments(mapping.port, mapping.target, "on"));
      const check = await run(["serve", "status", "--json"]);
      const after = check.code === 0 ? parseServeConfig(check.stdout) : null;
      if (applied.code !== 0 || !after || !servedByUs(after, mapping)) {
        await this.closeDoor();
        const denied = deniedServe(applied.stderr);
        this.publish({
          ...base,
          phase: denied ? "refused" : "failed",
          missing: [
            denied
              ? permission
              : failed(
                  "daemon",
                  applied.stderr || "tailscale serve did not take effect.",
                  "Try again.",
                ),
          ],
        });
        return;
      }
      if (funnelOpen(after, dnsName, mapping.port)) {
        await run(serveArguments(mapping.port, mapping.target, "off"));
        await this.closeDoor();
        this.publish({
          ...base,
          phase: "refused",
          missing: [
            failed(
              "noFunnel",
              "Tailscale Funnel turned on for the published port.",
              `Turn Funnel off for port ${mapping.port}.`,
            ),
          ],
        });
        return;
      }
    }
    store.saveHostSettings({ served: mapping });
    this.publish({ ...base, phase: "serving", origin, missing: [] });
  }
}
