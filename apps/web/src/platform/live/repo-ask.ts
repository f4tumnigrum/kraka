import { Refusal } from "@kraka/interface-core";
import type { RequestResult } from "@kraka/protocol";
import type { EnvironmentLink, LinkMethod, LinkPayload } from "./link";
import { refusalOf } from "./refusals";

export type Answer<K extends RequestResult["kind"]> = Extract<RequestResult, { kind: K }>;

export async function accepted<M extends LinkMethod>(
  link: EnvironmentLink,
  method: M,
  payload: LinkPayload<M>,
): Promise<RequestResult> {
  const receipt = await link.rpc(method, payload);
  const refusal = refusalOf(receipt);
  if (refusal !== null) {
    throw refusal;
  }
  if (receipt.kind !== "accepted") {
    throw new Refusal("err.generic.final");
  }
  return receipt.result;
}

export async function ask<M extends LinkMethod, K extends RequestResult["kind"]>(
  link: EnvironmentLink,
  method: M,
  payload: LinkPayload<M>,
  kind: K,
): Promise<Answer<K>> {
  const result = await accepted(link, method, payload);
  if (result.kind !== kind) {
    throw new Refusal("err.generic.final");
  }
  return result as Answer<K>;
}

export function refuse(key: string): Promise<never> {
  return Promise.reject(new Refusal(key));
}
