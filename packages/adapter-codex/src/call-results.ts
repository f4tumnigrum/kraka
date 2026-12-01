// The two results an adapter call returns: a value, or a refusal with its reason.
export const denied = (
  reason:
    | "unsupported"
    | "invalidState"
    | "invalidCapabilitySnapshot"
    | "alreadyClosed"
    | "unsafeToRetry"
    | "operationRejected"
    | "notAuthenticated"
    | "usageLimited",
  message: string | null = null,
) => ({ kind: "rejected", reason, message }) as const;
export const ok = <T>(value: T) => ({ kind: "ok", value }) as const;
