import * as v from "valibot";
import {
  canonicalJson,
  DEFAULT_DEVICE_PERMISSIONS,
  DEVICE_ADMIN_MINOR,
  DevicePairingResultSchema,
  PAIRING_LIMITS,
  PairingChallengeSchema,
  PairingPendingSchema,
  PairingRequestIdSchema,
  sanitizeDeviceLabel,
  type DesktopAddProblem,
  type EnvironmentIdentity,
  type PairingExchange,
  type PendingRegistration,
  type RegisteredDevice,
  type ServerHello,
} from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  completeLocalPairing,
  RouteAttempt,
  type InviteLink,
  type RouteDial,
  type TrustDetail,
} from "@kraka/client-runtime";
import { ensureDeviceKey, saveRegistration, type LocalDeviceKey } from "../device-key";
import { remoteRoute } from "./machine-store";

export type PairingEvent =
  | { readonly kind: "confirming"; readonly code: string; readonly requestId: string }
  | { readonly kind: "added"; readonly identity: EnvironmentIdentity; readonly origin: string }
  | {
      readonly kind: "failed";
      readonly problem: DesktopAddProblem;
      readonly detail: string | null;
    };

export interface PairingDevice {
  readonly device: () => Promise<LocalDeviceKey>;
  readonly save: (device: LocalDeviceKey, registration: RegisteredDevice) => RegisteredDevice;
}

type Rejection = Extract<
  v.InferOutput<typeof DevicePairingResultSchema>,
  { kind: "pairing.rejected" }
>;
type RouteFailure = Parameters<ConstructorParameters<typeof RouteAttempt>[3]["failed"]>[0];

const revokedCode = 4001;

export const jsonDial: RouteDial = (url, receive) => {
  const socket = new WebSocket(url);
  let ended = false;
  const end = (code?: number) => {
    if (ended) return;
    ended = true;
    receive(code === undefined ? { kind: "closed" } : { kind: "closed", code });
  };
  socket.onmessage = ({ data }) => {
    if (ended) return;
    let value: unknown;
    try {
      if (typeof data !== "string") throw Error("Binary pairing frame");
      value = JSON.parse(data);
    } catch {
      socket.close(1000);
      end(1007);
      return;
    }
    receive({ kind: "frame", value });
  };
  socket.onclose = ({ code }) => end(code);
  socket.onerror = () => end();
  return {
    send: (frame) => socket.send(JSON.stringify(frame)),
    close: (code) => {
      ended = true;
      socket.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 4000);
    },
  };
};

function rejectionProblem(reason: Rejection["reason"], confirming: boolean): DesktopAddProblem {
  switch (reason) {
    case "expired":
    case "alreadyExchanged":
      return "expired";
    case "cancelled":
      return confirming ? "declined" : "expired";
    case "notSelected":
      return "declined";
    case "invalidProof":
      return confirming ? "other" : "expired";
  }
}

function routeProblem(reason: RouteFailure, detail: TrustDetail | undefined): DesktopAddProblem {
  if (typeof reason === "object" && reason.kind === "wrongEnvironment") return "mismatch";
  if (detail?.stage === "environmentIdentity") return "mismatch";
  if (detail?.stage === "protocolVersion") return "outdated";
  return "unreachable";
}

export function pairMachine(input: {
  readonly invite: InviteLink;
  readonly dial: RouteDial;
  readonly device: PairingDevice;
  readonly report: (event: PairingEvent) => void;
  readonly label?: string | null;
  readonly waitMs?: number;
  readonly now?: () => number;
}): () => void {
  const { invite } = input;
  const now = input.now ?? Date.now;
  const route = remoteRoute(invite.identity, invite.origin);
  let done = false;
  let stage: "hello" | "request" | "challenge" | "completion" = "hello";
  let closeCode: number | undefined;
  let wait: ReturnType<typeof setTimeout> | undefined;
  let chain = Promise.resolve();
  let attempt: RouteAttempt | null = null;

  const finish = (event: PairingEvent) => {
    if (done) return;
    done = true;
    clearTimeout(wait);
    attempt?.close(1000);
    input.report(event);
  };
  const fail = (problem: DesktopAddProblem, detail: string | null = null) =>
    finish({ kind: "failed", problem, detail });

  if (route === null) {
    queueMicrotask(() => fail("malformed"));
    return () => undefined;
  }

  const dial: RouteDial = (url, receive) =>
    input.dial(url, (event) => {
      if (event.kind === "closed") closeCode = event.code;
      receive(event);
    });

  async function begin(hello: ServerHello, opened: RouteAttempt) {
    const device = await input.device.device();
    if (done) return;
    const pending: PendingRegistration = {
      kind: "pendingExchange",
      identity: hello.identity,
      deviceId: device.deviceId,
      keyId: device.keyId,
      publicKey: device.publicKey,
      target:
        invite.projectId === null
          ? { kind: "environment", environmentId: hello.identity.id }
          : { kind: "project", projectId: invite.projectId },
      requestId: v.parse(PairingRequestIdSchema, crypto.randomUUID()),
      inviteId: invite.inviteId,
      requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
      claimId: null,
    };
    let claimed = pending;
    const receive = async (raw: unknown) => {
      if (done) return;
      const result = v.safeParse(DevicePairingResultSchema, raw);
      if (result.success && result.output.kind === "pairing.rejected") {
        if (result.output.requestId !== pending.requestId) return fail("other");
        return fail(rejectionProblem(result.output.reason, stage !== "request"));
      }
      if (stage === "request") {
        const summary = v.safeParse(PairingPendingSchema, raw);
        if (
          !summary.success ||
          summary.output.environmentId !== pending.identity.id ||
          summary.output.inviteId !== pending.inviteId ||
          summary.output.requestId !== pending.requestId ||
          summary.output.deviceId !== pending.deviceId ||
          summary.output.publicKey !== pending.publicKey ||
          canonicalJson(summary.output.target) !== canonicalJson(pending.target) ||
          summary.output.permissions.length === 0 ||
          !summary.output.permissions.every((right) => pending.requestedPermissions.includes(right))
        )
          return fail("other");
        stage = "challenge";
        clearTimeout(wait);
        wait = setTimeout(() => fail("expired"), input.waitMs ?? PAIRING_LIMITS.inviteMs);
        input.report({
          kind: "confirming",
          code: summary.output.confirmationCode,
          requestId: pending.requestId,
        });
        return;
      }
      if (stage === "challenge") {
        const challenge = v.safeParse(PairingChallengeSchema, raw);
        if (!challenge.success || challenge.output.requestId !== pending.requestId)
          return fail("other");
        claimed = { ...pending, claimId: challenge.output.claimId };
        const fields: Omit<PairingExchange, "signature"> = {
          kind: "pairing.exchange",
          method: "pairing.exchange",
          protocolVersion: { major: 1, minor: 0 },
          environmentId: hello.identity.id,
          inviteId: pending.inviteId,
          requestId: pending.requestId,
          claimId: challenge.output.claimId,
          deviceId: pending.deviceId,
          deviceKeyId: pending.keyId,
          publicKey: pending.publicKey,
          challengeId: challenge.output.challengeId,
          challenge: challenge.output.challenge,
          sequence: 1,
        };
        const signature = await device.sign(canonicalJson(fields));
        if (done) return;
        stage = "completion";
        opened.send({ ...fields, signature });
        return;
      }
      if (!result.success || result.output.kind !== "pairing.completed") return fail("other");
      const completed = completeLocalPairing(
        claimed,
        claimed,
        hello.identity,
        result.output,
        now(),
      );
      if (completed.kind === "conflict") return fail("other");
      try {
        input.device.save(device, completed.registration);
      } catch {
        return fail("other");
      }
      finish({ kind: "added", identity: hello.identity, origin: route?.endpoint ?? invite.origin });
    };
    opened.stayPublic((raw) => {
      chain = chain.then(() => receive(raw)).catch(() => fail("other"));
    });
    stage = "request";
    opened.send({
      kind: "pairing.request",
      environmentId: pending.identity.id,
      inviteId: pending.inviteId,
      requestId: pending.requestId,
      deviceId: pending.deviceId,
      publicKey: pending.publicKey,
      target: pending.target,
      requestedPermissions: pending.requestedPermissions,
      ...(input.label === undefined ||
      input.label === null ||
      hello.protocolVersion.minor < DEVICE_ADMIN_MINOR
        ? {}
        : { label: input.label }),
    });
  }

  attempt = new RouteAttempt(
    route,
    invite.identity,
    {
      clock: {
        nowMilliseconds: () => performance.now(),
        utcMilliseconds: now,
        after(ms, run) {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
      },
      random: { bytes: (count) => crypto.getRandomValues(new Uint8Array(count)) },
      verify: verifyP256,
      dial,
      credentials: null,
    },
    {
      verified(hello) {
        const opened = attempt;
        if (opened === null || done) return;
        void begin(hello, opened).catch(() => fail("unavailable"));
      },
      authorized: () => undefined,
      configured: () => undefined,
      frame: () => undefined,
      failed(reason, detail) {
        if (done) return;
        if (stage === "hello") return fail(routeProblem(reason, detail));
        if (closeCode === revokedCode) return fail(stage === "request" ? "expired" : "declined");
        fail("unreachable");
      },
    },
  );
  attempt.open();
  return () => {
    if (done) return;
    done = true;
    clearTimeout(wait);
    attempt?.close();
  };
}

export function desktopDeviceLabel(machine: string | null): string {
  const named = machine === null ? null : sanitizeDeviceLabel(`Kraka desktop on ${machine}`);
  return named ?? "Kraka desktop";
}

export type Pairing = (invite: InviteLink, report: (event: PairingEvent) => void) => () => void;

export function desktopPairing(
  devices: string,
  label: string | null = null,
  dial: RouteDial = jsonDial,
): Pairing {
  return (invite, report) =>
    pairMachine({
      invite,
      dial,
      label,
      device: {
        device: () => ensureDeviceKey(devices),
        save: (device, registration) => saveRegistration(devices, device, registration),
      },
      report,
    });
}
