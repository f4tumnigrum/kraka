import { expect, test } from "bun:test";
import type * as v from "valibot";
import { accessMethods } from "./access-requests";
import { appMethods } from "./app-requests";
import { attachmentMethods } from "./attachment-requests";
import { checkpointMethods } from "./checkpoint-requests";
import { deviceMethods } from "./device-requests";
import { executorMethods } from "./executor-requests";
import { forgeMethods } from "./forge-requests";
import { gitMethods } from "./git-requests";
import { inputMethods } from "./input-requests";
import { previewMethods } from "./preview-requests";
import { projectMethods } from "./project-requests";
import { EXECUTOR_TOOL_METHODS, REQUEST_METHODS, type SignedRequest } from "./request-methods";
import { roundMethods } from "./round-requests";
import { scheduleMethods } from "./schedule-requests";
import { settingsMethods } from "./settings-requests";
import { subscriptionMethods } from "./subscription-requests";
import { terminalMethods } from "./terminal-requests";
import { threadMethods } from "./thread-requests";
import { todoMethods } from "./todo-requests";
import { workspaceMethods } from "./workspace-requests";
import { worktreeMethods } from "./worktree-requests";

// The method table is merged from one table per domain. These assertions are checked by the
// compiler: they fail the type check if the merge widens a method name to string, if a signed
// request no longer narrows by its method, or if two domains define the same key.

type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<_Proof extends true>(): void {}

type Methods = typeof REQUEST_METHODS;
type Request<Name extends SignedRequest["method"]> = Extract<SignedRequest, { method: Name }>;

test("a merged method keeps its literal name, permission and target", () => {
  assertType<Same<Methods["grantAccess"]["method"], "access.grant">>();
  assertType<Same<Methods["publishForge"]["method"], "forge.publish">>();
  assertType<Same<Methods["sendInput"]["method"], "input.send">>();
  assertType<Same<Methods["openTerminal"]["method"], "terminal.open">>();
  assertType<Same<Methods["startThread"]["method"], "thread.start">>();
  assertType<Same<Methods["writeWorkspaceFile"]["method"], "workspace.writeFile">>();
  assertType<Same<Methods["writeWorkspaceFile"]["permission"], "workspace.change">>();
  assertType<Same<Methods["writeWorkspaceFile"]["target"], "workspace">>();
  assertType<Same<string extends Methods[keyof Methods]["method"] ? true : false, false>>();

  expect(REQUEST_METHODS.sendInput.method).toBe("input.send");
  expect(REQUEST_METHODS.writeWorkspaceFile.additionalPermissions).toEqual(["thread.view"]);
});

test("a signed request narrows to one method by its name", () => {
  assertType<Same<SignedRequest["method"], Methods[keyof Methods]["method"]>>();
  assertType<Same<Request<"access.grant">, v.InferOutput<Methods["grantAccess"]["schema"]>>>();
  assertType<Same<Request<"forge.publish">, v.InferOutput<Methods["publishForge"]["schema"]>>>();
  assertType<Same<Request<"input.send">, v.InferOutput<Methods["sendInput"]["schema"]>>>();
  assertType<Same<Request<"terminal.open">, v.InferOutput<Methods["openTerminal"]["schema"]>>>();
  assertType<Same<Request<"thread.start">, v.InferOutput<Methods["startThread"]["schema"]>>>();

  // Control flow narrows the same way: the payload of each branch has its own fields.
  const subject = (request: SignedRequest) => {
    if (request.method === "input.send") return request.payload.content.text;
    if (request.method === "thread.rename") return request.payload.title;
    return request.method;
  };
  expect(typeof subject).toBe("function");
});

const executorTools = [
  "listBranches",
  "inspectCheckout",
  "moveCheckout",
  "readCheckoutMove",
  "sendInput",
  "answerQuestion",
  "prepareAttachment",
  "attachmentStatus",
  "releaseAttachment",
  "launchChildren",
  "readChild",
  "cancelChild",
  "stopWorkflow",
  "port.observe",
  "preview.list",
  "preview.open",
  "preview.navigate",
  "preview.resize",
  "preview.read",
  "preview.act",
  "preview.wait",
  "forge.links",
  "forge.linkPulls",
  "forge.unlinkPulls",
  "forge.checkLookup",
  "forge.failedLog",
  "forge.watch",
  "forge.stopWatch",
  "forge.watchStatus",
  "forge.history",
] as const;

test("the executor tools keep their keys and their order", () => {
  assertType<Same<keyof typeof EXECUTOR_TOOL_METHODS, (typeof executorTools)[number]>>();
  assertType<Same<(typeof EXECUTOR_TOOL_METHODS)["answerQuestion"]["method"], "todo.answer">>();
  assertType<Same<(typeof EXECUTOR_TOOL_METHODS)["port.observe"]["method"], "port.observe">>();

  expect(Object.keys(EXECUTOR_TOOL_METHODS)).toEqual([...executorTools]);
});

const domainTables = [
  accessMethods,
  appMethods,
  attachmentMethods,
  checkpointMethods,
  deviceMethods,
  executorMethods,
  forgeMethods,
  gitMethods,
  inputMethods,
  previewMethods,
  projectMethods,
  roundMethods,
  scheduleMethods,
  settingsMethods,
  subscriptionMethods,
  terminalMethods,
  threadMethods,
  todoMethods,
  workspaceMethods,
  worktreeMethods,
] as const;

/** The keys that a table shares with a table before it. One object literal used to reject these. */
type SharedKeys<Tables extends readonly unknown[], Seen = never> = Tables extends readonly [
  infer First,
  ...infer Rest,
]
  ? (keyof First & Seen) | SharedKeys<Rest, Seen | keyof First>
  : never;

test("no domain defines a key or a method name that another domain defines", () => {
  assertType<Same<SharedKeys<typeof domainTables>, never>>();

  const keys = domainTables.flatMap((table) => Object.keys(table));
  expect(Object.keys(REQUEST_METHODS)).toEqual(keys);
  const names = Object.values(REQUEST_METHODS).map((definition) => definition.method);
  expect(new Set(names).size).toBe(names.length);
});
