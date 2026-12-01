import { expect, test } from "bun:test";
import { commandId } from "./command-id";

test("a command id made from a text is that text", () => {
  expect<string>(commandId("register-project")).toBe("register-project");
});
test("command ids made without a text differ", () => {
  expect(commandId()).not.toBe(commandId());
});
