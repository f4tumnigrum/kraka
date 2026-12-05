import type { TailscaleMissing } from "@kraka/protocol";

export const TAILSCALE_SERVE = {
  ports: [443, 8443],
  leastVersion: [1, 52, 0],
  commandMs: 15_000,
  repairMs: 60_000,
} as const;

export type TailscaleStatus = {
  backend: string;
  dnsName: string | null;
  magicDns: boolean;
  https: boolean;
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export function parseTailscaleStatus(text: string): TailscaleStatus | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const status = record(raw);
  if (!status || typeof status.BackendState !== "string") return null;
  const self = record(status.Self);
  const tailnet = record(status.CurrentTailnet);
  const named = typeof self?.DNSName === "string" ? self.DNSName.replace(/\.$/, "") : "";
  const dnsName = /^[a-z0-9](?:[a-z0-9-]{0,62})(?:\.[a-z0-9](?:[a-z0-9-]{0,62}))+$/i.test(named)
    ? named.toLowerCase()
    : null;
  const domains = Array.isArray(status.CertDomains)
    ? status.CertDomains.filter((d): d is string => typeof d === "string")
    : [];
  return {
    backend: status.BackendState,
    dnsName,
    magicDns: tailnet ? tailnet.MagicDNSEnabled === true : dnsName !== null,
    https: dnsName !== null && domains.some((d) => d.toLowerCase() === dnsName),
  };
}

export function parseTailscaleVersion(text: string): string | null {
  try {
    const raw = record(JSON.parse(text));
    const named = raw?.majorMinorPatch ?? raw?.short;
    if (typeof named === "string") return /^\d+\.\d+\.\d+/.exec(named)?.[0] ?? null;
  } catch {}
  return /^\s*(\d+\.\d+\.\d+)/.exec(text)?.[1] ?? null;
}

export function serveSupported(version: string | null) {
  if (version === null) return true;
  const parts = version.split(".").map(Number);
  for (const [i, least] of TAILSCALE_SERVE.leastVersion.entries()) {
    const part = parts[i] ?? 0;
    if (part !== least) return part > least;
  }
  return true;
}

export function missingPrerequisites(found: {
  binary: boolean;
  version: string | null;
  status: TailscaleStatus | null;
}): TailscaleMissing[] {
  if (!found.binary)
    return [
      {
        prerequisite: "binary",
        detail: "The tailscale command was not found on PATH or in the Tailscale app.",
        nextStep: "Install Tailscale from tailscale.com/download and sign in.",
      },
    ];
  if (!serveSupported(found.version))
    return [
      {
        prerequisite: "binary",
        detail: `Tailscale ${found.version} predates the serve command this uses (1.52).`,
        nextStep: "Update Tailscale.",
      },
    ];
  const status = found.status;
  if (!status)
    return [
      {
        prerequisite: "daemon",
        detail: "tailscale status did not answer.",
        nextStep: "Start Tailscale and try again.",
      },
    ];
  if (status.backend === "NeedsLogin" || status.backend === "NeedsMachineAuth")
    return [
      {
        prerequisite: "login",
        detail:
          status.backend === "NeedsLogin"
            ? "This computer is not signed in to a tailnet."
            : "The tailnet administrator has not approved this computer yet.",
        nextStep:
          status.backend === "NeedsLogin"
            ? "Sign in to Tailscale on this computer."
            : "Approve this computer in the Tailscale admin console.",
      },
    ];
  if (status.backend === "InUseOtherUser")
    return [
      {
        prerequisite: "login",
        detail: "Tailscale on this computer is in use by another user.",
        nextStep: "Sign in to Tailscale as yourself on this computer.",
      },
    ];
  if (status.backend !== "Running")
    return [
      {
        prerequisite: "daemon",
        detail: `Tailscale is ${status.backend === "Stopped" ? "turned off" : "not running yet"}.`,
        nextStep: "Turn Tailscale on (tailscale up) and try again.",
      },
    ];
  const missing: TailscaleMissing[] = [];
  if (!status.magicDns || !status.dnsName)
    missing.push({
      prerequisite: "magicDns",
      detail: "MagicDNS is off, so this computer has no tailnet name.",
      nextStep: "Turn on MagicDNS on the DNS page of the Tailscale admin console.",
    });
  else if (!status.https)
    missing.push({
      prerequisite: "https",
      detail: "HTTPS certificates are not enabled for this tailnet.",
      nextStep: "Enable HTTPS Certificates on the DNS page of the Tailscale admin console.",
    });
  return missing;
}

type PortUse = { web: Map<string, Map<string, string | null>> | null };

function collectPorts(config: Record<string, unknown>, into: Map<number, PortUse>) {
  const tcp = record(config.TCP) ?? {};
  for (const [port, handler] of Object.entries(tcp)) {
    const n = Number(port);
    const h = record(handler);
    const web = h?.HTTPS === true || h?.HTTP === true;
    const prior = into.get(n);
    into.set(n, { web: web && prior?.web !== null ? (prior?.web ?? new Map()) : null });
  }
  const web = record(config.Web) ?? {};
  for (const [hostPort, server] of Object.entries(web)) {
    const at = hostPort.lastIndexOf(":");
    const host = hostPort.slice(0, at).toLowerCase();
    const n = Number(hostPort.slice(at + 1));
    const use = into.get(n) ?? { web: new Map() };
    into.set(n, use);
    if (!use.web) continue;
    const handlers = new Map<string, string | null>();
    for (const [path, handler] of Object.entries(record(record(server)?.Handlers) ?? {})) {
      const h = record(handler);
      const keys = Object.keys(h ?? {});
      handlers.set(
        path,
        typeof h?.Proxy === "string" && keys.length === 1 && keys[0] === "Proxy" ? h.Proxy : null,
      );
    }
    use.web.set(host, handlers);
  }
  for (const nested of Object.values(record(config.Foreground) ?? {})) {
    const inner = record(nested);
    if (inner) collectPorts(inner, into);
  }
}

export type ServeConfigView = {
  ports: Map<number, PortUse>;
  funnel: Set<string>;
};

export function parseServeConfig(text: string): ServeConfigView | null {
  const trimmed = text.trim();
  let raw: unknown = {};
  if (trimmed) {
    try {
      raw = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  const config = record(raw);
  if (!config) return null;
  const ports = new Map<number, PortUse>();
  collectPorts(config, ports);
  const funnel = new Set<string>();
  for (const [hostPort, on] of Object.entries(record(config.AllowFunnel) ?? {}))
    if (on === true) funnel.add(hostPort.toLowerCase());
  return { ports, funnel };
}

function holds(view: ServeConfigView, port: number, dnsName: string, target: string) {
  const use = view.ports.get(port);
  if (!use?.web || use.web.size !== 1) return false;
  const handlers = use.web.get(dnsName);
  return handlers?.size === 1 && handlers.get("/") === target;
}

export type ServePlan =
  | { kind: "present"; port: number }
  | { kind: "apply"; port: number }
  | { kind: "conflict"; detail: string };

export function planServe(
  view: ServeConfigView,
  dnsName: string,
  target: string,
  previous: string | null,
): ServePlan {
  for (const port of TAILSCALE_SERVE.ports)
    if (holds(view, port, dnsName, target)) return { kind: "present", port };
  if (previous)
    for (const port of TAILSCALE_SERVE.ports)
      if (holds(view, port, dnsName, previous)) return { kind: "apply", port };
  for (const port of TAILSCALE_SERVE.ports)
    if (!view.ports.has(port)) return { kind: "apply", port };
  return {
    kind: "conflict",
    detail: `Tailscale Serve already publishes other content on ports ${TAILSCALE_SERVE.ports.join(" and ")} of this computer.`,
  };
}

export function servedByUs(
  view: ServeConfigView,
  served: { dnsName: string; port: number; target: string },
) {
  return holds(view, served.port, served.dnsName, served.target);
}

export function funnelOpen(view: ServeConfigView, dnsName: string, port: number) {
  return view.funnel.has(`${dnsName}:${port}`);
}

export function tailscaleOrigin(dnsName: string, port: number) {
  return port === 443 ? `https://${dnsName}` : `https://${dnsName}:${port}`;
}

export function serveArguments(port: number, target: string, turn: "on" | "off") {
  return turn === "on"
    ? ["serve", "--bg", `--https=${port}`, target]
    : ["serve", `--https=${port}`, "off"];
}

export function deniedServe(output: string) {
  return /access denied|permission denied|not allowed|must be root|--operator/i.test(output);
}
