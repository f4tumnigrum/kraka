import { afterEach, expect, test } from "bun:test";
import type { SignedRequest } from "@kraka/protocol";
import { createBrowserCredentials } from "../src/storage";
import { openWorkLink, type WorkLink } from "../src/work-link";
import { FakeEnvironment, installBrowser, origin, until } from "./browser-double";

const day = 86_400_000;
const opened: WorkLink[] = [];

afterEach(() => {
  for (const link of opened.splice(0)) link.close();
});

type Renewal = Extract<SignedRequest, { method: "device.renewKey" }>;

function open(environment: FakeEnvironment, invite: string | null) {
  const link = openWorkLink({
    socket: environment.thread(),
    control: environment.control(),
    invite,
  });
  opened.push(link);
  return link;
}

const sendable = (link: WorkLink) => link.state.get().session.phase === "sendable";

async function pair(lifetime: number) {
  installBrowser();
  const environment = await FakeEnvironment.create();
  environment.version = { major: 1, minor: 16 };
  environment.keyLifetimeMs = lifetime;
  const link = open(environment, environment.invite);
  await until(() => link.state.get().pairing?.stage === "identify", "identify");
  await link.pairing.proceed();
  await until(() => link.state.get().pairing?.stage === "request", "request");
  await link.pairing.proceed("Studio laptop");
  await until(() => {
    const pairing = link.state.get().pairing;
    return pairing?.stage === "approve" && pairing.pending !== null;
  }, "confirmation code");
  return { environment, link };
}

function accept(environment: FakeEnvironment) {
  environment.answers.set("device.renewKey", (request) => {
    const { payload, signer } = request as Renewal & { signer: { deviceId: string } };
    return {
      kind: "accepted",
      result: {
        kind: "keyRenewed",
        deviceKey: {
          id: payload.keyId,
          deviceId: signer.deviceId,
          publicKey: payload.publicKey,
          state: { kind: "usable", expiresAt: Date.now() + 30 * day },
        },
      },
    };
  });
}

async function held() {
  const credentials = createBrowserCredentials({ origin, environmentId: "studio" as never });
  const found = await credentials.discover("studio" as never);
  return {
    registration:
      found.kind === "available" && found.registration.kind === "registered"
        ? found.registration
        : null,
    renewal: await credentials.renewal(),
    found,
  };
}

const renewals = (environment: FakeEnvironment) =>
  environment.of("device.renewKey") as unknown as Renewal[];

test("a key inside the renewal window is renewed once and the link reconnects with the successor", async () => {
  const { environment, link } = await pair(3 * day);
  accept(environment);
  environment.approve();
  await until(() => renewals(environment).length === 1, "a renewal request");
  const [request] = renewals(environment);
  if (request === undefined) throw Error("No renewal request");
  await until(() => environment.signers.at(-1) === request.payload.keyId, "the successor key");
  await until(() => sendable(link), "sendable with the successor");
  const after = await held();
  expect(after.registration?.keyId).toBe(request.payload.keyId);
  expect(after.registration?.publicKey).toBe(request.payload.publicKey);
  expect(after.registration?.deviceKey.state).toMatchObject({ kind: "usable" });
  expect(after.renewal).toBeNull();
  expect(link.state.get().device).toMatchObject({ label: "Studio laptop", environmentWide: false });
  expect(renewals(environment)).toHaveLength(1);
}, 15000);

test("a key outside the renewal window sends no renewal", async () => {
  const { environment, link } = await pair(30 * day);
  accept(environment);
  environment.approve();
  await until(() => sendable(link), "sendable");
  const feed = link.openList(null);
  await until(() => environment.of("subscription.openList").length > 0, "the list opens");
  await new Promise((resolve) => setTimeout(resolve, 50));
  feed.close();
  expect(renewals(environment)).toHaveLength(0);
  expect((await held()).renewal).toBeNull();
}, 15000);

test("a refused renewal keeps the old key working and forgets the successor", async () => {
  const { environment, link } = await pair(3 * day);
  environment.answers.set("device.renewKey", () => ({
    kind: "rejected",
    failure: { kind: "invalidState" },
  }));
  environment.approve();
  await until(() => renewals(environment).length === 1, "a renewal request");
  const before = environment.signers.at(-1);
  await until(async () => (await held()).renewal === null, "the successor dropped");
  const after = await held();
  expect(after.registration?.keyId).toBe(before);
  expect(sendable(link)).toBe(true);
  environment.drop();
  await until(() => environment.signers.length > 1, "a reconnect");
  await until(() => sendable(link), "sendable again");
  expect(environment.signers.at(-1)).toBe(before);
}, 15000);

test("a confirmation for another key is not adopted", async () => {
  const { environment, link } = await pair(3 * day);
  environment.answers.set("device.renewKey", (request) => {
    const { signer } = request as Renewal & { signer: { deviceId: string; keyId: string } };
    return {
      kind: "accepted",
      result: {
        kind: "keyRenewed",
        deviceKey: {
          id: "someone-else",
          deviceId: signer.deviceId,
          publicKey: (request as Renewal).payload.publicKey,
          state: { kind: "usable", expiresAt: Date.now() + 30 * day },
        },
      },
    };
  });
  environment.approve();
  await until(() => renewals(environment).length === 1, "a renewal request");
  await new Promise((resolve) => setTimeout(resolve, 50));
  const after = await held();
  expect(after.registration?.keyId).toBe(environment.signers[0]);
  expect(after.renewal?.keyId).toBe(renewals(environment)[0]?.payload.keyId);
  expect(sendable(link)).toBe(true);
}, 15000);

test("a renewal persisted before a crash is sent again unchanged and adopted on the next start", async () => {
  const { environment, link } = await pair(3 * day);
  environment.answers.set("device.renewKey", () => undefined);
  environment.approve();
  await until(() => renewals(environment).length === 1, "a renewal request");
  const [first] = renewals(environment);
  if (first === undefined) throw Error("No renewal request");
  expect((await held()).renewal).toMatchObject({
    commandId: first.commandId,
    keyId: first.payload.keyId,
  });
  link.close();
  accept(environment);
  const next = open(environment, null);
  await until(() => renewals(environment).length === 2, "the renewal sent again");
  const second = renewals(environment)[1];
  expect(second?.commandId).toBe(first.commandId);
  expect(second?.payload).toEqual(first.payload);
  await until(() => environment.signers.at(-1) === first.payload.keyId, "the successor key");
  await until(() => sendable(next), "sendable with the successor");
  expect((await held()).registration?.keyId).toBe(first.payload.keyId);
}, 15000);

test("two tabs renewing at once send one renewal and both move to the successor", async () => {
  const { environment, link } = await pair(3 * day);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  environment.answers.set("device.renewKey", (request) => {
    void gate.then(() => {
      const { payload, signer } = request as Renewal & { signer: { deviceId: string } };
      environment.notify({
        kind: "accepted",
        commandId: request.commandId,
        result: {
          kind: "keyRenewed",
          deviceKey: {
            id: payload.keyId,
            deviceId: signer.deviceId,
            publicKey: payload.publicKey,
            state: { kind: "usable", expiresAt: Date.now() + 30 * day },
          },
        },
      } as never);
    });
    return undefined;
  });
  environment.approve();
  await until(() => renewals(environment).length === 1, "the first tab renews");
  const other = open(environment, null);
  await until(() => sendable(other), "the second tab connects");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(renewals(environment)).toHaveLength(1);
  release();
  const successor = renewals(environment)[0]?.payload.keyId;
  await until(async () => (await held()).registration?.keyId === successor, "adopted");
  environment.drop();
  await until(
    () => environment.signers.filter((keyId) => keyId === successor).length >= 2,
    "both tabs on the successor",
  );
  await until(() => sendable(link) && sendable(other), "both sendable");
  expect(renewals(environment)).toHaveLength(1);
}, 15000);

test("a revoked key forgets the registration and asks to pair again", async () => {
  const { environment, link } = await pair(30 * day);
  environment.approve();
  await until(() => sendable(link), "sendable");
  const keyId = environment.signers.at(-1);
  if (keyId === undefined) throw Error("No signer");
  environment.rejecting.set(keyId, "revokedKey");
  environment.drop();
  await until(() => link.state.get().pairing?.stage === "request", "pair again");
  expect(link.state.get()).toMatchObject({
    session: {
      phase: "failed",
      failure: { stage: "route", reason: { kind: "authenticationRejected", reason: "revokedKey" } },
    },
    pairing: { stage: "request", invite: null },
    device: null,
    permissions: [],
  });
  expect((await held()).found.kind).toBe("notRegistered");
  expect(link.pairing.offer(environment.invite)).toBe(true);
  expect(link.state.get().session).toMatchObject({ phase: "unpaired", reason: "notRegistered" });
}, 15000);

test("forgetting the device removes its keys and returns to pairing", async () => {
  const { environment, link } = await pair(30 * day);
  environment.approve();
  await until(() => sendable(link), "sendable");
  expect(await link.forget()).toBe(true);
  await until(() => link.state.get().pairing?.stage === "request", "pairing");
  expect(link.state.get()).toMatchObject({
    session: { phase: "unpaired", reason: "notRegistered" },
    pairing: { stage: "request", invite: null },
    device: null,
  });
  expect((await held()).found.kind).toBe("notRegistered");
}, 15000);
