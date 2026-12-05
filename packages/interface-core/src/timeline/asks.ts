import type {
  ApprovalBody,
  Question,
  SecretBody,
  ThreadRequest,
  ThreadRound,
  ThreadSnapshot,
} from "./thread";

export type Ask =
  | {
      readonly kind: "approval";
      readonly key: string;
      readonly request: ThreadRequest;
      readonly body: ApprovalBody;
    }
  | {
      readonly kind: "plan";
      readonly key: string;
      readonly request: ThreadRequest;
      readonly body: ApprovalBody;
    }
  | {
      readonly kind: "question";
      readonly key: string;
      readonly request: ThreadRequest;
      readonly question: Question;
      readonly step: number;
      readonly steps: number;
    }
  | {
      readonly kind: "secret";
      readonly key: string;
      readonly request: ThreadRequest;
      readonly body: SecretBody;
    }
  | { readonly kind: "limit"; readonly key: string; readonly round: ThreadRound }
  | { readonly kind: "uncertain"; readonly key: string; readonly round: ThreadRound }
  | { readonly kind: "review"; readonly key: string; readonly round: ThreadRound };

export type AskKind = Ask["kind"];

const order: Readonly<Record<AskKind, number>> = {
  approval: 0,
  plan: 1,
  question: 2,
  secret: 3,
  limit: 4,
  uncertain: 5,
  review: 6,
};

export function asksOf(snapshot: ThreadSnapshot): readonly Ask[] {
  const asks: Ask[] = [];
  const open = snapshot.requests
    .filter((request) => request.state === "open")
    .sort(
      (first, second) =>
        Number(first.threadId !== null) - Number(second.threadId !== null) ||
        first.order - second.order ||
        (first.id < second.id ? -1 : first.id > second.id ? 1 : 0),
    );
  for (const request of open) {
    const body = request.body;
    switch (body.kind) {
      case "approval":
        asks.push({
          kind: body.plan === null ? "approval" : "plan",
          key: `request:${request.id}`,
          request,
          body,
        });
        break;
      case "question":
        body.questions.forEach((question, index) => {
          asks.push({
            kind: "question",
            key: `request:${request.id}:${question.key}`,
            request,
            question,
            step: index + 1,
            steps: body.questions.length,
          });
        });
        break;
      case "secret":
        asks.push({ kind: "secret", key: `request:${request.id}`, request, body });
        break;
    }
  }
  const settled = snapshot.rounds.filter(
    (round) =>
      !round.rolledBack &&
      round.state !== "queued" &&
      round.state !== "held" &&
      round.state !== "sending",
  );
  let last: ThreadRound | undefined;
  for (const round of settled) {
    if (last === undefined || round.order >= last.order) {
      last = round;
    }
  }
  if (last !== undefined && last.limit !== null) {
    asks.push({ kind: "limit", key: `limit:${last.id}`, round: last });
  } else if (last !== undefined && last.state === "uncertain") {
    asks.push({ kind: "uncertain", key: `uncertain:${last.id}`, round: last });
  } else if (last !== undefined && last.id === snapshot.review && last.state === "finished") {
    asks.push({ kind: "review", key: `review:${last.id}`, round: last });
  }
  return asks
    .map((ask, index) => ({ ask, index }))
    .sort(
      (first, second) =>
        order[first.ask.kind] - order[second.ask.kind] || first.index - second.index,
    )
    .map((entry) => entry.ask);
}

export function pageOf(asks: readonly Ask[], current: string | null, index: number): number {
  const found = current === null ? -1 : asks.findIndex((ask) => ask.key === current);
  return found !== -1 ? found : Math.max(0, Math.min(index, asks.length - 1));
}
