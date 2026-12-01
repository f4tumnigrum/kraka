import {
  type Conversation,
  type Language,
  Refusal,
  type RowState,
  type Text,
  elapsed,
  format,
  languageTags,
  sayIn,
  sentence,
} from "@kraka/interface-core";

export function timeLabel(text: Text, language: Language, now: number, then: number): string {
  const passed = elapsed(now, then);
  switch (passed.unit) {
    case "now":
      return text.time.now;
    case "minutes":
      return text.time.minutes(passed.value);
    case "hours":
      return text.time.hours(passed.value);
    case "days":
      return text.time.days(passed.value);
    case "date":
      return new Intl.DateTimeFormat(
        languageTags[language],
        new Date(now).getFullYear() === new Date(then).getFullYear()
          ? { month: "short", day: "numeric" }
          : { year: "numeric", month: "short", day: "numeric" },
      ).format(then);
  }
}

export function sentences(language: Language, parts: readonly string[]): string {
  return parts.join(language === "zh" ? "" : " ");
}

export function phrases(language: Language, parts: readonly string[]): string {
  const say = sayIn(language);
  const [first = "", ...rest] = parts;
  return rest.reduce((joined, next) => say("say.list.phrase_pair", { first: joined, next }), first);
}

export function titleOf(text: Text, conversation: Conversation): string {
  return conversation.title === undefined || conversation.title === ""
    ? text.list.untitled
    : conversation.title;
}

export function tellState(
  text: Text,
  conversation: Conversation,
  state: RowState | null,
): readonly string[] {
  switch (state) {
    case null:
      return [];
    case "done":
      return [text.list.unread];
    case "approval":
    case "question": {
      const { approvals, questions } = conversation.pending;
      const waiting = [
        ...(approvals > 0 ? [text.list.approvals(approvals)] : []),
        ...(questions > 0 ? [text.list.questions(questions)] : []),
      ];
      return waiting.length === 0 ? [text.list.statuses.waiting_user] : waiting;
    }
    case "stopping":
    case "running":
    case "waiting_agents":
    case "unbound":
    case "interrupted":
    case "failed":
    case "held":
      return [text.list.statuses[state]];
  }
}

export function modelOf(conversation: Conversation): string | null {
  return conversation.model?.model_id ?? conversation.native_model ?? null;
}

export function explain(text: Text, language: Language, error: unknown): string {
  if (error instanceof Refusal) {
    const known = sentence(language, error.key);
    return known === null ? text.list.unexplained(error.key) : format(known, error.args, language);
  }
  return text.list.unexplained(error instanceof Error ? error.name : "Error");
}
