import { expect, test } from "bun:test";
import { TodoReplyContentSchema, TodoRequestBodySchema } from "@kraka/protocol";
import * as v from "valibot";
import { acceptsReply } from "./todo-answers";

const body = v.parse(TodoRequestBodySchema, {
  kind: "question",
  questions: [
    { key: "one", text: "Which start?", choices: ["cold", "warm"] },
    { key: "many", text: "Which checks?", choices: ["lint", "types", "a, b"], multiple: true },
    { key: "free", text: "Anything else?", choices: [] },
  ],
});

function reply(
  one: Readonly<Record<string, unknown>>,
  many: Readonly<Record<string, unknown>>,
  free: Readonly<Record<string, unknown>> = { answer: "no" },
) {
  return v.parse(TodoReplyContentSchema, {
    kind: "question",
    answers: [
      { questionKey: "one", ...one },
      { questionKey: "many", ...many },
      { questionKey: "free", ...free },
    ],
  });
}

test("a single choice is accepted with or without the selected list", () => {
  expect(acceptsReply(body, reply({ answer: "cold" }, { answer: "lint" }))).toBe(true);
  expect(
    acceptsReply(
      body,
      reply({ answer: "cold", selected: ["cold"] }, { answer: "types", selected: ["types"] }),
    ),
  ).toBe(true);
});

test("several choices are accepted only where the question allows them", () => {
  expect(
    acceptsReply(
      body,
      reply({ answer: "cold" }, { answer: "lint, a, b", selected: ["lint", "a, b"] }),
    ),
  ).toBe(true);
  expect(
    acceptsReply(
      body,
      reply({ answer: "cold, warm", selected: ["cold", "warm"] }, { answer: "lint" }),
    ),
  ).toBe(false);
});

test("a reply is refused when its text and its selection disagree or leave the choices", () => {
  expect(acceptsReply(body, reply({ answer: "cold" }, { answer: "lint, types" }))).toBe(false);
  expect(
    acceptsReply(body, reply({ answer: "cold" }, { answer: "lint", selected: ["lint", "types"] })),
  ).toBe(false);
  expect(
    acceptsReply(
      body,
      reply({ answer: "cold" }, { answer: "lint, lint", selected: ["lint", "lint"] }),
    ),
  ).toBe(false);
  expect(acceptsReply(body, reply({ answer: "tepid" }, { answer: "lint" }))).toBe(false);
  expect(
    acceptsReply(
      body,
      reply({ answer: "cold" }, { answer: "lint" }, { answer: "no", selected: ["no"] }),
    ),
  ).toBe(false);
});
