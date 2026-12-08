import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { echoHarnesses, until } from "../sync/testing";
import { createHost } from ".";
import { type AgentMessage, parentOf, subagentRun } from "./messages";
import { sessionStore } from "./session-store";

const textOf = (message?: AgentMessage) => message?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("|");

test("a background run goes on after its turn: its news patch the reply that holds it, and the agent's own reply is a turn", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  const session = () => host.sessions().find((each) => each.id === id);
  await host.send(id, "/background");
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  const run = () => subagentRun(chat.messages, "bg1");

  // The turn is over; its agent still runs, and the session says so apart from its status.
  expect(run()?.info).toMatchObject({ status: "running", background: true });
  expect(session()).toMatchObject({ status: "ready", background: true });

  await until(() => run()?.info?.status === "done");
  const finished = run();
  expect(finished?.info?.endedAt).toBeDefined();
  expect(finished?.info?.result).toBe("One migration touches users.");
  // Its step, a Read with its result, is nested under the call that started it.
  expect(finished?.steps.map((part) => [parentOf(part), "state" in part ? part.state : undefined])).toEqual([["bg1", "output-available"]]);
  // The patch went into the reply that holds the run, not a new one.
  expect(chat.messages.slice(0, 2).map((message) => message.role)).toEqual(["user", "assistant"]);

  // The CLI's reply to the finished task: a normal turn (an assistant reply with its usage), then the session is idle.
  await until(() => chat.messages.length === 3 && chat.status === "ready");
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant", "assistant"]);
  expect(textOf(chat.messages[2])).toBe("The audit found one migration that touches users.");
  expect(chat.messages[2].metadata?.usage?.totalTokens).toBeDefined();
  await until(() => session()?.background === false);
  expect(session()?.status).toBe("ready");
});

test("a host that restarts finds a run left running stopped, and its session neither failed nor in the background", async () => {
  const scope = "restart";
  const store = sessionStore(scope, SessionStore.inMemory());
  const id = "left-running";
  await store.save({ id, agent: "claude-code", workspace: "/work", updated: 1, title: "Audit", permissionMode: "default", status: "ready", waiting: false, queue: [] }, undefined, undefined, undefined, [
    { id: "u1", role: "user", parts: [{ type: "text", text: "audit" }] },
    { id: "a1", role: "assistant", parts: [
      { type: "text", text: "It audits." },
      { type: "data-subagent", id: "bg1", data: { status: "running", background: true, startedAt: 5, description: "Audit" } },
    ] },
  ]);
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  const release = host.retainChat(id);
  try {
    await host.ready;
    const chat = host.chat(id);
    await until(() => chat.messages.length === 2);
    expect(subagentRun(chat.messages, "bg1")?.info).toMatchObject({ status: "stopped", error: "Host restarted", description: "Audit", startedAt: 5 });
    expect(subagentRun(chat.messages, "bg1")?.info?.endedAt).toBeUndefined();
    expect(chat.status).toBe("ready");
    expect(host.sessions().find((each) => each.id === id)).toMatchObject({ status: "ready" });
    expect(host.sessions().find((each) => each.id === id)?.background).toBeFalsy();
  } finally {
    release();
  }
});

test("a patched reply is saved, and a session with a run in the background is not unloaded", async () => {
  const scope = "saved";
  const store = sessionStore(scope, SessionStore.inMemory());
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  await host.ready;
  const id = await host.createSession("/work");
  const release = host.retainChat(id);
  await host.send(id, "/background");
  await until(() => host.chat(id).status === "ready" && host.chat(id).messages.length === 2);
  // Nothing unloads the chat while its run goes on: the patches have somewhere to go.
  release();
  await until(() => subagentRun(host.chat(id).messages, "bg1")?.info?.status === "done");
  expect(host.chat(id).messages.length).toBeGreaterThanOrEqual(2);
  // Once everything settles, what is stored is what the chat shows.
  await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready" && host.sessions().every((session) => !session.background));
  await new Promise((resolve) => setTimeout(resolve, 600));
  const saved = await store.page(id);
  const reply = saved.messages.find((message) => message.role === "assistant");
  expect(reply && subagentRun([reply], "bg1")?.info?.status).toBe("done");
  expect(saved.messages.length).toBe(3);
});
