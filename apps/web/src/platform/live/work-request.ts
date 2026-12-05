import type { SessionSnapshot } from "@kraka/client-runtime";
import { type MessageKey, Refusal } from "@kraka/interface-core";
import type { CommandReceipt, RequestResult } from "@kraka/protocol";
import * as v from "valibot";
import type { EnvironmentLink, LinkMethod, LinkPayload } from "./link";
import { refusalOf } from "./refusals";

export type Sendable = Extract<SessionSnapshot, { phase: "sendable" }>;

export type ResultKind = RequestResult["kind"];

export type ResultOf<K extends ResultKind> = Extract<RequestResult, { kind: K }>;

export function refusal(key: MessageKey, args: Readonly<Record<string, string | number>> = {}) {
  return new Refusal(key, args);
}

export function sendableOf(link: EnvironmentLink): Sendable | null {
  const session = link.state.get().session;
  return session.phase === "sendable" ? session : null;
}

function opening(link: EnvironmentLink): boolean {
  const state = link.state.get();
  const session = state.session;
  const phase = session.phase;
  return (
    phase === "opening" ||
    (phase === "helloVerified" && session.unpairedReason === null) ||
    phase === "authorizedAwaitingConfiguration" ||
    (phase === "failed" && state.reconnecting)
  );
}

export function sendableSoon(link: EnvironmentLink, waitMs: number): Promise<Sendable> {
  return new Promise((resolve, reject) => {
    let stop = (): void => undefined;
    const timer = setTimeout(() => {
      stop();
      reject(refusal("local.client.offline"));
    }, waitMs);
    const check = (): boolean => {
      const session = sendableOf(link);
      if (session === null && opening(link)) return false;
      clearTimeout(timer);
      stop();
      if (session === null) reject(refusal("local.client.offline"));
      else resolve(session);
      return true;
    };
    if (!check()) stop = link.state.subscribe(check);
  });
}

export function minorOf(session: Sendable): number {
  return session.authorization.protocolVersion.minor;
}

export function parsed<S extends v.GenericSchema>(
  schema: S,
  value: unknown,
  path: string,
): v.InferOutput<S> {
  const result = v.safeParse(schema, value);
  if (!result.success) throw refusal("err.proto.invalid_params", { path });
  return result.output;
}

export async function receiptOf<M extends LinkMethod>(
  link: EnvironmentLink,
  method: M,
  payload: LinkPayload<M>,
): Promise<CommandReceipt> {
  if (sendableOf(link) === null) throw refusal("local.client.offline");
  try {
    return await link.rpc(method, payload);
  } catch (error) {
    throw error instanceof Refusal ? error : refusal("local.client.connection_lost");
  }
}

export async function requestResult<M extends LinkMethod, K extends ResultKind>(
  link: EnvironmentLink,
  method: M,
  payload: LinkPayload<M>,
  kind: K,
): Promise<ResultOf<K>> {
  const receipt = await receiptOf(link, method, payload);
  const refused = refusalOf(receipt);
  if (refused !== null) throw refused;
  const matches = (result: RequestResult): result is ResultOf<K> => result.kind === kind;
  if (receipt.kind === "accepted" && matches(receipt.result)) return receipt.result;
  throw refusal("err.generic.final");
}
