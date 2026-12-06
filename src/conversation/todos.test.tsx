import { expect, open, test } from "nsh/test";
import type { AgentMessage } from "../host/messages";
import { summaryOf, turnPlan } from "./todos";

const reply = (parts: AgentMessage["parts"]): AgentMessage => ({ id: "r", role: "assistant", parts });
const prompt: AgentMessage = { id: "p", role: "user", parts: [{ type: "text", text: "go" }] };

test("the turn's plan is its latest list, Claude's or Codex's; a new prompt's turn starts without one", () => {
  const todo = reply([
    { type: "tool-TodoWrite", toolCallId: "t", state: "output-available", input: { todos: [{ content: "Read", activeForm: "Reading", status: "completed" }, { content: "Fix", activeForm: "Fixing", status: "in_progress" }] }, output: { oldTodos: [], newTodos: [] } },
  ]);
  const plan = turnPlan([prompt, todo]);
  expect(plan?.todos).toEqual([{ text: "Read", status: "completed" }, { text: "Fixing", status: "in_progress" }]);
  expect(summaryOf(plan?.todos ?? [])).toBe("1 of 2 · Fixing");
  const codex = reply([
    { type: "tool-update_plan", toolCallId: "u", state: "output-available", input: { explanation: "Tests first", plan: [{ step: "Ship", status: "completed" }] }, output: { plan: [] } },
  ]);
  expect(turnPlan([prompt, codex])).toEqual({ toolCallId: "u", todos: [{ text: "Ship", status: "completed" }], explanation: "Tests first" });
  expect(summaryOf(turnPlan([prompt, codex])?.todos ?? [])).toBe("1 of 1 · Done");
  expect(turnPlan([prompt, todo, prompt])).toBeUndefined();
});

test("the plan shows over the composer while the turn runs, opens to its steps, follows the agent, stays after, and closes", async () => {
  const app = await open("./todos.preview.tsx", { platform: "macos", width: 1400, height: 1000 });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", "/plan");
  await app.press("role:button[Send]");
  await app.waitFor("label:Plan: 0 of 3 · Reading the code");
  await app.press("label:Plan: 0 of 3 · Reading the code");
  await app.waitFor("label:In progress: Reading the code");
  expect(app.shows("label:To do: Test it")).toBe(true);
  // It opens beside the conversation too.
  await app.press("role:button[Open plan in panel]");
  await app.waitFor("text:0 of 3 done");
  await app.press("role:button[Allow]");
  await app.waitFor("label:Plan: 1 of 3 · Fixing the bug");
  await app.waitFor("text:1 of 3 done");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  // The turn ended: it stays until the next prompt, or until closed.
  expect(app.shows("label:Done: Read the code")).toBe(true);
  await app.press("role:button[Close plan]");
  await app.waitFor("label:Plan: 1 of 3 · Fixing the bug", { state: "gone" });
});

test("a prompt sent while the agent works is queued over the composer, edited, and goes once the turn ends", async () => {
  const app = await open("./todos.preview.tsx", { platform: "macos", width: 1400, height: 1000 });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", "first");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.type("label:Prompt", "second");
  await app.press("role:button[Queue for when the turn ends]");
  await app.waitFor("label:Queued: second");
  expect(app.shows("text:1 queued")).toBe(true);
  await app.press("role:button[Edit queued prompt]");
  await app.type("label:Queued prompt", " please");
  await app.press("role:button[Save]");
  await app.waitFor("label:Queued: second please");
  await app.press("role:button[Allow]");
  // The turn ended: the queued prompt is the next turn's.
  await app.waitFor("text:echo: second please");
  await app.waitFor("label:Queue", { state: "gone" });
});
