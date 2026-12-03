import { expect, test } from "bun:test";
import {
  claudeEffort,
  claudeModelMatches,
  claudeOptionsOffered,
  claudeSignIn,
} from "./instance-services";

test("sign-in is read from the account shapes Claude 2.1.335 reports", () => {
  expect(
    claudeSignIn({
      email: "person@example.invalid",
      subscriptionType: "Claude Max",
      apiProvider: "firstParty",
    }),
  ).toBe("yes");
  expect(claudeSignIn({ tokenSource: "claude.ai", apiProvider: "firstParty" })).toBe("yes");
  expect(claudeSignIn({ apiKeySource: "ANTHROPIC_API_KEY", apiProvider: "firstParty" })).toBe(
    "yes",
  );
  expect(claudeSignIn({ tokenSource: "none", apiProvider: "firstParty" })).toBe("no");
  expect(claudeSignIn({})).toBe("no");
  expect(claudeSignIn({ apiProvider: "bedrock" })).toBe("unknown");
  expect(claudeSignIn({ apiProvider: "gateway" })).toBe("unknown");
}, 5000);

const offered = [
  { value: "default", resolvedModel: "claude-opus-5-5" },
  { value: "haiku", resolvedModel: "claude-haiku-5-5" },
  { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001" },
  { value: "claude-sonnet-4-6" },
];

test("an alias row matches the model the CLI init reports for it", () => {
  expect(claudeModelMatches("claude-haiku-5-5", "haiku", offered)).toBe(true);
  expect(claudeModelMatches("claude-opus-5-5", "default", offered)).toBe(true);
  expect(claudeModelMatches("claude-sonnet-4-6", "claude-sonnet-4-6", offered)).toBe(true);
  expect(claudeModelMatches("claude-opus-5-5", "haiku", offered)).toBe(false);
  expect(claudeModelMatches("claude-haiku-5-5", "haiku", [])).toBe(false);
  expect(claudeModelMatches("claude-sonnet-4-6", "sonnet", offered)).toBe(false);
}, 5000);

test("only an offered effort level is accepted when a session starts", () => {
  const options = { effort: { kind: "enum", values: ["low", "medium", "high"] } };
  expect(claudeOptionsOffered({}, {})).toBe(true);
  expect(claudeOptionsOffered({ effort: "low" }, options)).toBe(true);
  expect(claudeOptionsOffered({ effort: "max" }, options)).toBe(false);
  expect(claudeOptionsOffered({ effort: "low" }, {})).toBe(false);
  expect(claudeOptionsOffered({ effort: 1 }, options)).toBe(false);
  expect(
    claudeOptionsOffered({ speed: "fast" }, { speed: { kind: "enum", values: ["fast"] } }),
  ).toBe(false);
  expect(claudeEffort("low")).toEqual({ effort: "low" });
  expect(claudeEffort("extreme")).toEqual({});
  expect(claudeEffort(undefined)).toEqual({});
}, 5000);
