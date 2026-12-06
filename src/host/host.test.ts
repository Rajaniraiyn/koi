import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { failingOnce } from "../sync/testing";
import { createHost } from ".";
import type { AgentMessage } from "./messages";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};
const prompts = (messages: AgentMessage[]) => messages.filter((message) => message.role === "user").map((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""));
const asking = (host: ReturnType<typeof createHost>, id: string) => () => host.chat(id).messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false;

test("a failed turn holds the queue, and the next prompt begins a turn of its own, which releases it", async () => {
  const host = createHost("fails", echoHarnesses);
  const id = await host.createSession("/work");
  const queue = () => host.sessions().find((session) => session.id === id)?.queue.map((each) => each.text);
  await host.send(id, "first");
  await until(asking(host, id));
  await host.queue(id, "/fail");
  await host.queue(id, "after");
  await host.approve(id, "a", true);
  await until(() => host.chat(id).status === "error");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(queue()).toEqual(["after"]);
  expect(prompts(host.chat(id).messages)).toEqual(["first", "/fail"]);
  // The next prompt is a new turn, not a steer of the dead one.
  await host.send(id, "again");
  await until(asking(host, id));
  expect(prompts(host.chat(id).messages)).toEqual(["first", "/fail", "again"]);
  await host.approve(id, "a", true);
  await until(() => prompts(host.chat(id).messages).join("|") === "first|/fail|again|after");
});

test("a host keeps its state under keys of its own", async () => {
  const one = createHost("one", echoHarnesses);
  await one.addWorkspace("/mine");
  const other = createHost("two", echoHarnesses);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(one.workspaces()).toEqual(["/mine"]);
  expect(other.workspaces()).toEqual([]);
  expect(await Storage.getItem("host:one:workspaces")).toBe(JSON.stringify(["/mine"]));
  // Asked as it was created, each agent's models are kept for the next launch.
  const kept = await one.models("codex", true);
  expect(JSON.parse((await Storage.getItem("host:one:models:codex")) ?? "null")).toEqual(kept);
});

test("a host whose own keys are empty starts from what the bare keys of older launches hold, and keeps it under its own", async () => {
  await Storage.setItem("workspaces", JSON.stringify(["/old"]));
  await Storage.setItem("agent", "codex");
  await Storage.setItem("workspace-defaults", JSON.stringify({ "/old": { agent: "claude-code", agents: { "claude-code": { model: "opus", permissionMode: "plan" } } } }));
  await Storage.setItem("defaults", "not json at all");
  try {
    const host = createHost("migrated", echoHarnesses);
    await until(() => host.workspaces().length === 1);
    expect(host.workspaces()).toEqual(["/old"]);
    expect((await host.workspaceDefaults("/new")).agent).toBe("codex");
    expect(await host.workspaceDefaults("/old")).toMatchObject({ agent: "claude-code", agents: { "claude-code": { model: "opus" } } });
    expect(await Storage.getItem("host:migrated:workspaces")).toBe(JSON.stringify(["/old"]));
    expect(await Storage.getItem("host:migrated:agent")).toBe(JSON.stringify("codex"));
    // What is invalid is not kept.
    expect(await Storage.getItem("host:migrated:defaults")).toBeNull();
  } finally {
    for (const key of ["workspaces", "agent", "workspace-defaults", "defaults"]) await Storage.removeItem(key);
  }
});

test("Retry runs a failed turn again for its prompt: one user message, the failed reply gone, the turn counted from the retry", async () => {
  const { harnesses, prompts: given } = failingOnce();
  const host = createHost("retries", harnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "fix it");
  await until(() => chat.status === "error");
  const sentAt = chat.messages[0].metadata?.createdAt ?? 0;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await host.regenerate(id);
  await until(() => chat.status === "ready");
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(prompts(chat.messages)).toEqual(["fix it"]);
  expect(chat.messages[1].parts.some((part) => part.type === "text" && part.text === "echo: fix it")).toBe(true);
  expect(chat.messages[0].metadata?.createdAt ?? 0).toBeGreaterThan(sentAt);
  expect(given).toEqual(["fix it", "fix it"]);
});
