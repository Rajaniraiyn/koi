import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { failingOnce } from "../sync/testing";
import { createHost } from ".";
import type { AgentMessage } from "./messages";
import { fakeSystem } from "./testing";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};
const prompts = (messages: AgentMessage[]) => messages.filter((message) => message.role === "user").map((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""));
const asking = (host: ReturnType<typeof createHost>, id: string) => () => host.chat(id).messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false;

test("a failed turn holds the queue, and the next prompt begins a turn of its own, which releases it", async () => {
  const host = createHost("fails", "fails", echoHarnesses);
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
  const one = createHost("one", "one", echoHarnesses);
  await one.addWorkspace("/mine");
  const other = createHost("two", "two", echoHarnesses);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(one.workspaces()).toEqual(["/mine"]);
  expect(other.workspaces()).toEqual([]);
  expect(await Storage.getItem("host:one:workspaces")).toBe(JSON.stringify(["/mine"]));
  // Once requested, a harness's models are kept for the next launch.
  const kept = await one.models("codex", true);
  expect(JSON.parse((await Storage.getItem("host:one:models:codex")) ?? "null")).toEqual(kept);
});

test("discovery is scoped to requested harnesses and limits concurrent probes", async () => {
  const calls: string[] = [];
  let running = 0;
  let peak = 0;
  const sample = echoHarnesses.codex.harness;
  const harness = (id: string) => ({
    ...sample,
    models: async () => {
      calls.push(id);
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running--;
      return [{ id, label: id }];
    },
  });
  const host = createHost("discovery", "discovery", {
    ...echoHarnesses,
    codex: { harness: harness("codex") },
    "claude-code": { harness: harness("claude-code") },
    opencode: { harness: harness("opencode") },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(calls).toEqual([]);
  await host.models("codex", true);
  expect(calls).toEqual(["codex"]);
  await Promise.all([host.models("codex", true, true), host.models("claude-code", true), host.models("opencode", true)]);
  expect(calls).toEqual(["codex", "codex", "claude-code", "opencode"]);
  expect(peak).toBe(2);
});

test("Retry runs a failed turn again for its prompt: one user message, the failed reply gone, the turn counted from the retry", async () => {
  const { harnesses, prompts: given } = failingOnce();
  const host = createHost("retries", "retries", harnesses);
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

test("a host reads its machine through the system it is given: files, folders, changes, and what a turn leaves behind", async () => {
  const fake = fakeSystem({ files: { "/w/a.txt": "hello", "/w/sub/b.txt": "b" }, script: (argv) => (argv[0] === "git" ? { exitCode: 128 } : undefined) });
  const host = createHost("fake", "fake", echoHarnesses, fake.system);
  expect(host.home).toBe(fake.system.home);
  expect(await host.readFile("/w/a.txt")).toEqual({ kind: "text", text: "hello", size: 5 });
  expect(await host.folders("/w")).toEqual(["sub"]);
  expect(await host.changes("/w")).toEqual({ repo: false });
  expect((await host.listFiles("/w", "")).map((entry) => entry.name)).toEqual(["sub", "a.txt"]);
  expect((await host.findFiles("/w", "b")).map((match) => match.path)).toEqual(["sub/b.txt"]);
  // A turn that ends tells the system its workspace's files may have changed: once, when it ends.
  const id = await host.createSession("/w");
  await host.send(id, "go");
  await until(asking(host, id));
  expect(fake.changed).toEqual([]);
  await host.approve(id, "a", true);
  await until(() => host.chat(id).status === "ready");
  await until(() => fake.changed.length > 0);
  expect(fake.changed).toEqual(["/w"]);
  await host.removeWorkspace("/w");
  expect(fake.closed).toEqual(["/w"]);
});

test("each host keeps its state under its own id, never another's, whatever their names", async () => {
  try {
    const here = createHost("this", "Same name", echoHarnesses);
    await here.addWorkspace("/mine");
    expect(JSON.parse((await Storage.getItem("host:this:workspaces")) ?? "null")).toEqual(["/mine"]);
    // An SSH machine's host, named the same, starts from nothing.
    const remote = createHost("ssh:box", "Same name", echoHarnesses);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(remote.workspaces()).toEqual([]);
  } finally {
    for (const key of ["host:this:workspaces", "host:ssh:box:workspaces"]) await Storage.removeItem(key);
  }
});
