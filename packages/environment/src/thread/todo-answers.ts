import type { TodoReplyContent, TodoRequestBody } from "@kraka/protocol";

export function acceptsReply(body: TodoRequestBody, content: TodoReplyContent) {
  if (content.kind === "approval")
    return (
      body.kind === "approval" &&
      body.choices.some(
        (c) =>
          c.key === content.choiceKey &&
          c.scope === content.scope &&
          (content.decision !== "allowEdited" || c.allowsEdit),
      )
    );
  if (body.kind !== "question") return false;
  const answers = new Map(content.answers.map((a) => [a.questionKey, a]));
  return (
    answers.size === content.answers.length &&
    answers.size === body.questions.length &&
    new Set(body.questions.map((q) => q.key)).size === answers.size &&
    body.questions.every((q) => {
      const given = answers.get(q.key);
      if (given === undefined) return false;
      if (!q.choices.length) return given.selected === undefined;
      const selected = given.selected ?? [given.answer];
      return (
        (selected.length === 1 || q.multiple === true) &&
        new Set(selected).size === selected.length &&
        selected.every((choice) => q.choices.includes(choice)) &&
        given.answer === selected.join(", ")
      );
    })
  );
}
