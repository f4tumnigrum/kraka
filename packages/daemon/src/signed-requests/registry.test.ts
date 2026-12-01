import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_SECRET_METHOD, REQUEST_METHODS } from "@kraka/protocol";
import { plain } from "./context";
import { offers, registered, sharedMethods } from "./registry";

/** The methods whose declaration differs from `plain` in one trait, in registry order. */
function declaring(trait: keyof typeof plain) {
  return [...registered]
    .filter(([, route]) => route.declared[trait] !== plain[trait])
    .map(([method]) => method);
}

// A method that gains or loses a property changes one of these lists. That is the point: the
// list is where a reviewer sees it.
test("the registry holds 157 methods, and these are the ones that are not plain", () => {
  expect(registered.size).toBe(157);
  expect(declaring("needs")).toEqual([
    "attachment.upload",
    "attachment.status",
    "attachment.release",
    "attachment.download",
    "input.send",
    "thread.start",
    "todo.answer",
  ]);
  expect(declaring("executorChannel")).toEqual(["settings.write", "todo.submitSecret"]);
  expect(declaring("toolReceipt")).toEqual(["attachment.upload"]);
  expect(declaring("whileNotAccepting")).toEqual(["environment.upgrade"]);
  expect(declaring("returned")).toEqual([
    "git.readStatus",
    "thread.changeLifecycle",
    "thread.readEarlierSettled",
    "thread.readPage",
  ]);
  expect(declaring("recheck")).toEqual([
    "executor.cancelLogin",
    "executor.readLogin",
    "executor.readQuota",
    "executor.refreshQuota",
    "executor.startLogin",
    "terminal.list",
    "terminal.open",
    "terminal.resize",
  ]);
  const special = new Set(
    Object.keys(plain).flatMap((trait) => declaring(trait as keyof typeof plain)),
  );
  expect(special.size).toBe(22);
}, 5000);

// A source other than a thread connection reaches the same handlers as a device for these and
// for no others. Which of them a source sends is the source's own list. A method joins this
// list when its handler asks nothing of a thread connection.
test("twenty-five methods may come from any source", () => {
  expect(sharedMethods()).toEqual([
    "environment.upgrade",
    "executor.configure",
    "executor.refresh",
    "forge.account",
    "input.cancelQueued",
    "input.dropUnknown",
    "input.editQueued",
    "input.releaseQueue",
    "input.reorderQueue",
    "input.resendUnknown",
    "input.send",
    "input.steer",
    "project.register",
    "project.repositorySource",
    "round.forceStop",
    "round.forceStopStatus",
    "round.readStop",
    "round.stop",
    "settings.read",
    "settings.write",
    "thread.rename",
    "thread.start",
    "worktree.prepare",
    "worktree.prepareFromCheckout",
    "worktree.retrySetup",
  ]);
}, 5000);

// server.hello is signed and sent as written, so the order is part of what a client receives.
test("the offers keep the order and the minors server.hello has always sent", () => {
  expect(offers).toEqual([
    { feature: "timelineItems", minor: 0 },
    { feature: "directoryDiff", minor: 0 },
    { feature: "attachmentTransfers", minor: 3 },
    { feature: "forgeConflictHistory", minor: 0 },
    { feature: "privateSecretSubmission", minor: 0 },
    { feature: "queueEditing", minor: 0 },
    { feature: "scheduledTasks", minor: 0 },
    { feature: "startFromCheckout", minor: 0 },
    { minor: 2 },
    { minor: 2 },
  ]);
}, 5000);

/**
 * The text of every string literal in a source file, and of the fixed parts of every template
 * literal. Comments are skipped. A literal in a type position counts like any other.
 */
function stringLiterals(source: string) {
  const found: string[] = [];
  // One entry per open template literal: how deep its current `${` expression is in braces.
  const templates: number[] = [];
  let at = 0;
  function quoted(close: string) {
    let text = "";
    for (at++; at < source.length && source[at] !== close; at++) {
      if (source[at] === "\\") at++;
      text += source[at];
    }
    at++;
    found.push(text);
  }
  function template() {
    let text = "";
    for (; at < source.length; at++) {
      if (source[at] === "\\") text += source[++at];
      else if (source[at] === "`") {
        at++;
        found.push(text);
        return;
      } else if (source.startsWith("${", at)) {
        at += 2;
        found.push(text);
        templates.push(0);
        return;
      } else text += source[at];
    }
  }
  while (at < source.length) {
    const here = source[at];
    if (source.startsWith("//", at)) at = source.indexOf("\n", at) + 1 || source.length;
    else if (source.startsWith("/*", at)) at = source.indexOf("*/", at) + 2;
    else if (here === '"' || here === "'") quoted(here);
    else if (here === "`") {
      at++;
      template();
    } else if (here === "{" && templates.length) {
      templates.push((templates.pop() ?? 0) + 1);
      at++;
    } else if (here === "}" && templates.length) {
      at++;
      const depth = templates.pop() ?? 0;
      if (depth === 0) template();
      else templates.push(depth - 1);
    } else at++;
  }
  return found;
}

test("the scanner reads strings, template parts and nothing from comments", () => {
  const source = [
    'const a = "input.send"; // "thread.start"',
    "/* 'round.stop' */ const b = 'git.readStatus';",
    'const c = `x${a === "todo.answer" ? `in ${b}` : { k: 1 }}y`;',
  ].join("\n");
  expect(stringLiterals(source)).toEqual([
    "input.send",
    "git.readStatus",
    "x",
    "todo.answer",
    "in ",
    "",
    "y",
  ]);
}, 5000);

// The connection asks the registry what a method needs. It names no method itself, in code or
// in a type. The names it may not write are every method the protocol defines.
test("the thread connection names no method", () => {
  const methods = new Set<string>([
    ...Object.values(REQUEST_METHODS).map((definition) => definition.method),
    PRIVATE_SECRET_METHOD.method,
    "session.authenticate",
  ]);
  expect(methods.size).toBeGreaterThan(157);
  const source = readFileSync(join(import.meta.dir, "../connection/thread-connection.ts"), "utf8");
  const literals = stringLiterals(source);
  // The scan really read this file: these are message kinds and features it does write.
  expect(literals).toContain("server.hello");
  expect(literals).toContain("perStreamFlowControl");
  expect(literals.filter((literal) => methods.has(literal))).toEqual([]);
}, 5000);
