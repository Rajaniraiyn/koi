import { effect, signal } from "nsh";
import { expect, test } from "nsh/test";
import { claudeCodeTools } from "../harness/claude-tools";
import { defineHarness, finishTurn, noHostTools, startTurn } from "../harness/define";
import { slowHarnesses } from "../harness/echo";
import { createHost, type SessionInfo } from "../host";
import type { AgentMessage } from "../host/messages";
import { deferred } from "../lib/deferred";
import { type Admit, type Channel, connect, serve } from ".";
import { echoHarnesses, failingOnce, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);
const words = (messages: AgentMessage[]) => messages.at(-1)?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("|") ?? "";

test("a paired device drives a host's session and mirrors its chat", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");

  await remote.addWorkspace("/work");
  await until(() => remote.workspaces().includes("/work"));
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "hi");

  const tool = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => tool()?.state === "approval-requested");
  expect(remote.sessions()[0]).toMatchObject({ id, title: "hi", status: "streaming" });

  await remote.approve(id, "a", true);
  await until(() => chat.status === "ready" && tool()?.state === "output-available");
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(chat.messages[1].parts.some((part) => part.type === "text" && part.text === "echo: hi")).toBe(true);
  // A tool the harness declares arrives typed: Claude Code's own `BashInput` and `BashOutput`.
  const bash = tool();
  if (bash?.type === "tool-bash" && bash.state === "output-available") expect([bash.input.command, (bash.output as { stdout: string }).stdout]).toEqual(["ls", "ran"]);
  else throw new Error(`expected a finished tool-bash part, got ${bash?.type}`);
  // The host's own view is the same chat.
  expect(JSON.stringify(host.chat(id).messages)).toBe(JSON.stringify(chat.messages));
});

test("a mirror cancels a superseded Changes reply and sends only the workspace to its host", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  const started = deferred<void>();
  const finish = deferred<void>();
  const received: unknown[][] = [];
  serve({
    ...host,
    async changes(...args) {
      received.push(args);
      if (received.length === 1) {
        started.resolve();
        await finish.promise;
      }
      return { repo: false };
    },
  }, here, admit);

  const remote = await connect(there, "424242");
  try {
    const controller = new AbortController();
    const superseded = remote.changes("/work", controller.signal);
    await started.promise;
    controller.abort();
    await expect(superseded).rejects.toThrow("Call cancelled");
    expect(await remote.changes("/work")).toEqual({ repo: false });
    expect(received).toEqual([["/work"], ["/work"]]);
  } finally {
    finish.resolve();
    remote.close();
  }
});

test("a Changes request cancelled during reconnect settles before the next connection", async () => {
  const [here, there] = loopback();
  serve(createHost("desk", "desk", echoHarnesses), here, admit);
  const remote = await connect(there, "424242");
  try {
    here.close();
    await until(() => remote.connection() === "reconnecting");
    const controller = new AbortController();
    let reason: unknown;
    const pending = remote.changes("/work", controller.signal).catch((error) => (reason = error));
    const cancelled = new Error("Preview closed");
    controller.abort(cancelled);
    await until(() => reason === cancelled);
    expect(await pending).toBe(cancelled);
    expect(remote.connection()).toBe("reconnecting");
  } finally {
    remote.close();
  }
});

test("a device without the pairing code is refused", async () => {
  const [here, there] = loopback();
  serve(createHost("desk", "desk"), here, admit);
  let error = "";
  await connect(there, "000000").catch((reason) => (error = reason.message));
  expect(error).toBe("Wrong or expired pairing code");
});

test("pairing keeps workspace and session updates received before the hello reply", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  const session = await host.createSession("/work");
  const sessions = signal<SessionInfo[]>([]);
  let changed = false;
  let observed: Parameters<typeof host.observe>[0] | undefined;
  serve({
    ...host,
    observe(listener) {
      observed = listener;
      return host.observe(listener);
    },
    workspaces() {
      if (changed) return ["/work"];
      queueMicrotask(() => {
        changed = true;
        sessions.set(host.sessions());
        observed?.({ type: "lists" });
      });
      return [];
    },
    sessions,
  }, here, admit);

  const remote = await connect(there, "424242");
  expect(remote.workspaces()).toEqual(["/work"]);
  expect(remote.sessions().map((each) => each.id)).toEqual([session]);
  remote.close();
});

test("pairing rejects a channel that closes as the hello reply arrives", async () => {
  const [here, there] = loopback();
  serve(createHost("desk", "desk", echoHarnesses), {
    ...here,
    send(text) {
      here.send(text);
      here.close();
    },
  }, admit);
  await expect(connect(there, "424242")).rejects.toThrow("Lost the connection");
});

test("a local secret is admitted only from this machine, and the hello names the install it serves", async () => {
  const local: Admit = (secret, here) => (here && secret === "rendezvous" ? secret : undefined);
  const host = createHost("this", "desk", echoHarnesses);
  const reach = async (here: boolean) => {
    const [near, far] = loopback();
    serve(host, near, local, { id: "install", local: here });
    return connect(far, "rendezvous").then((mirror) => (mirror.close(), mirror.id), (error: Error) => error.message);
  };
  expect(await reach(true)).toBe("install");
  expect(await reach(false)).toBe("Wrong or expired pairing code");
});

test("a session changes harness before its first message and requires confirmation afterward", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  await remote.setAgent(id, "codex");
  await until(() => remote.sessions()[0]?.agent === "codex");
  await remote.send(id, "hi");
  let refused = "";
  await remote.setAgent(id, "claude-code").catch((error) => (refused = error.message));
  expect(refused).toBe("Confirm the model or harness change for the current session selection.");
  expect(host.sessions().find((session) => session.id === id)?.agent).toBe("codex");
  const next = await remote.createSession("/work");
  await until(() => remote.sessions().find((session) => session.id === next)?.agent === "codex");
});

test("a confirmed harness change keeps the transcript and gives the next runtime the prior conversation", async () => {
  const host = createHost("switch-desk", "desk", echoHarnesses);
  await host.setDefaults({ agents: { codex: { model: "gpt-test" } } });
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  const confirmed = { agent: "claude-code", model: null } as const;
  await remote.send(id, "the original request");
  await until(() => remote.sessions()[0]?.waiting === true);
  await expect(remote.selectModel(id, { agent: "codex", confirmed })).rejects.toThrow("Wait for");
  await remote.approve(id, "a", false);
  await until(() => chat.status === "ready");
  const original = JSON.stringify(chat.messages);

  await expect(remote.setModel(id, "opus")).rejects.toThrow("Confirm");
  await remote.selectModel(id, { agent: "codex", confirmed });
  await until(() => remote.sessions()[0]?.model === "gpt-test");
  expect(JSON.stringify(chat.messages)).toBe(original);
  await expect(remote.selectModel(id, { agent: "codex", model: "gpt-other", confirmed })).rejects.toThrow("Confirm");

  await remote.send(id, "the next request");
  await until(() => words(chat.messages).includes("Prior user message"));
  expect(words(chat.messages)).toContain("the original request");
  expect(words(chat.messages)).toContain("the next request");
  await remote.approve(id, "a", false);
  await until(() => chat.status === "ready");
  await remote.send(id, "another turn");
  await until(() => words(chat.messages) === "echo: another turn");
  await remote.approve(id, "a", false);
  await until(() => chat.status === "ready");
  await remote.send(id, "/rename Renamed by the new agent");
  await until(() => remote.sessions().find((session) => session.id === id)?.title === "Renamed by the new agent");
  await remote.approve(id, "a", false);
});

test("paired devices discover native harness controls and can override them for a session", async () => {
  const values: string[] = [];
  const probes: [string, string | undefined][] = [];
  const option = (value: string) => ({
    id: "native-depth", label: "Depth", kind: "choice" as const, value,
    choices: [{ id: "brief", label: "Brief" }, { id: "thorough", label: "Thorough" }],
  });
  const harness = defineHarness("configurable", (_start, _resumed, events) => ({
    async promptTurn(options) {
      const value = String(options.options?.["native-depth"] ?? "brief");
      values.push(value);
      events.options([option(value)]);
      startTurn(options, "native");
      finishTurn(options.emit, { unified: "stop", raw: "end_turn" });
      return { done: Promise.resolve(), submitToolApproval: noHostTools, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }), {
    discoverOptions: async (_sandbox, workspace, model) => {
      probes.push([workspace, model]);
      return [option("brief")];
    },
  });
  const host = createHost("options-desk", "desk", { ...echoHarnesses, opencode: { harness } });
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  expect(await remote.harnessOptions("opencode")).toEqual([option("brief")]);
  await remote.setDefaults({ agent: "opencode", agents: { opencode: { options: { "native-depth": "thorough" } } } });
  const id = await remote.createSession("/work");
  expect(remote.scopedHarnessOptions).toBe(true);
  await remote.setModel(id, "native");
  expect(await remote.harnessOptions("opencode", { workspace: "/work", model: "native" })).toEqual([option("thorough")]);
  expect(probes.at(-1)).toEqual(["/work", "native"]);
  await remote.setHarnessOption(id, "native-depth", "brief");
  await remote.setModel(id, "native-next");
  expect(await remote.harnessOptions("opencode", { workspace: "/work", model: "native-next", session: id })).toEqual([option("brief")]);
  expect(probes.at(-1)).toEqual(["/work", "native-next"]);
  await remote.send(id, "first");
  await until(() => values.length === 1);
  await expect(remote.setHarnessOption(id, "native-depth", "unknown")).rejects.toThrow();
  await remote.setHarnessOption(id, "native-depth", "thorough");
  await until(() => remote.sessions()[0]?.status === "ready");
  await remote.send(id, "next");
  await until(() => values.length === 2);
  expect(values).toEqual(["brief", "thorough"]);
});

test("a device sets a session's permission mode, allows for the session, and steers a running turn", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  await remote.setAgent(id, "claude-code");
  await remote.setPermissionMode(id, "acceptEdits");
  await until(() => remote.sessions()[0]?.permissionMode === "acceptEdits");
  expect((await remote.workspaceDefaults("/work")).agents["claude-code"].permissionMode).toBe("acceptEdits");
  // The next session in the workspace starts in the mode last chosen there.
  const next = await remote.createSession("/work");
  await until(() => remote.sessions().find((session) => session.id === next)?.permissionMode === "acceptEdits");

  const chat = remote.chat(id);
  await remote.send(id, "hi");
  const tool = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => tool()?.state === "approval-requested");
  await remote.send(id, "also this");
  // Queued until the agent takes it in (the echo agent: after its tool), then in the reply where it did.
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "data-steer" && part.data.text === "also this") ?? false);
  expect(chat.messages.at(-1)?.parts.some((part) => part.type === "steering-message")).toBe(false);
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant"]);

  await remote.approve(id, "a", "allow-session");
  await until(() => chat.status === "ready" && tool()?.state === "output-available");
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "steering-message" && part.parts[0]?.type === "text" && part.parts[0].text === "also this") ?? false);
  expect(chat.messages.at(-1)?.parts.some((part) => part.type === "text" && part.text === "steered: also this")).toBe(true);
  const bash = tool();
  if (bash?.type === "tool-bash" && bash.state === "output-available") expect((bash.output as { stdout: string }).stdout).toBe("ran for the session in acceptEdits");
  else throw new Error(`expected a finished tool-bash part, got ${bash?.type}`);
});

test("each workspace remembers the agent, model and mode its sessions last used, for its new sessions", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const session = (id: string) => remote.sessions().find((each) => each.id === id);
  const first = await remote.createSession("/a");
  await remote.setAgent(first, "codex");
  await remote.setModel(first, "gpt-test");
  const codexMode = (await remote.workspaceDefaults("/a")).agents.codex.permissionMode;
  await remote.send(first, "hi");
  expect(await remote.workspaceDefaults("/a")).toMatchObject({ agent: "codex", agents: { codex: { model: "gpt-test", permissionMode: codexMode } } });
  // A new session in /a starts with them; one in /b keeps its own memory.
  const again = await remote.createSession("/a");
  await until(() => session(again)?.agent === "codex" && session(again)?.model === "gpt-test");
  const other = await remote.createSession("/b");
  await remote.setAgent(other, "claude-code");
  await remote.setModel(other, "opus");
  await remote.setPermissionMode(other, "acceptEdits");
  expect((await remote.workspaceDefaults("/a")).agents.codex.model).toBe("gpt-test");
  expect(await remote.workspaceDefaults("/b")).toMatchObject({ agent: "claude-code", agents: { "claude-code": { model: "opus", permissionMode: "acceptEdits" } } });
  // Switching a draft session back to an agent picks up that agent's memory in the workspace.
  const third = await remote.createSession("/b");
  await remote.setAgent(third, "codex");
  await until(() => session(third)?.agent === "codex");
  expect(session(third)?.model).toBeUndefined();
});

test("a host reports each agent's health, asked once per launch", async () => {
  const host = createHost("health-desk", "health-desk", echoHarnesses);
  // This launch's answer, once it came, is what every later ask gets (until a refresh).
  const fresh = await host.health(false, true);
  expect(fresh.codex?.installed).toBe(true);
  // Kept by agent (`catalog.ts`): each agent's answer is the same object, the whole a new gathering of them.
  expect((await host.health()).codex).toBe(fresh.codex);
});

test("the agent's own title replaces the first prompt's, on the host and its mirror", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const title = () => remote.sessions().find((session) => session.id === id)?.title;
  await remote.send(id, "/rename Fix the login flow");
  // The prompt is the placeholder until the agent names the session.
  await until(() => title() === "Fix the login flow");
  expect(host.sessions().find((session) => session.id === id)?.title).toBe("Fix the login flow");
  // A later prompt does not take it back.
  await remote.approve(id, "a", true);
  await until(() => remote.chat(id).status === "ready");
  await remote.send(id, "and the signup flow");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(title()).toBe("Fix the login flow");
});

test("a view that throws while a turn streams cannot break the turn or strand a mirror", async () => {
  const host = createHost("desk", "desk", slowHarnesses(30, 10));
  const [here, there] = loopback();
  // Each word at once: the view opens while the host is a few words ahead of the mirror at most.
  serve(host, here, admit, { batch: 0 });
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "go");
  await until(() => words(chat.messages).includes("w5"));
  // The desktop opens the session mid-turn: its view renders inside the chat's writes, and from here on it throws.
  let thrown = 0;
  effect(() => {
    const view = host.chat(id);
    if (view.status === "streaming" && words(view.messages).includes("w8")) throw (thrown++, new Error("a view failed to render"));
  });
  await until(() => thrown > 0 && chat.status === "ready");
  expect(words(chat.messages).endsWith("|done")).toBe(true);
  expect(host.chat(id).status).toBe("ready");
  expect(host.sessions()[0].status).toBe("ready");
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

test("a mirror that loses a chunk replays the turn", async () => {
  const host = createHost("desk", "desk", slowHarnesses(30, 10));
  const [here, there] = loopback();
  let dropped = 0;
  // The host's side loses one chunk of the turn (a send that failed).
  const lossy: Channel = { ...here, send: (text) => (!dropped && text.includes('"type":"chunk"') && text.includes('"sequence":5,') ? void dropped++ : here.send(text)) };
  serve(host, lossy, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "go");
  await until(() => host.chat(id).status === "ready" && chat.status === "ready");
  expect(dropped).toBe(1);
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

test("a mirror that reconnects mid-turn resumes its chats and catches up", async () => {
  const host = createHost("desk", "desk", slowHarnesses(40, 10));
  const [here, there] = loopback();
  let disconnected = false;
  serve(host, { ...here, send: (text) => { if (!disconnected) here.send(text); } }, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "go");
  await until(() => words(chat.messages).includes("w5"));
  disconnected = true;
  remote.close();
  await until(() => !remote.connected() && chat.status === "ready");
  await until(() => words(host.chat(id).messages).includes("w15")); // the turn goes on while it is away
  const [again, back] = loopback();
  serve(host, again, admit);
  await remote.reconnect(back);
  expect(remote.connected()).toBe(true);
  await until(() => host.chat(id).status === "ready" && chat.status === "ready");
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

test("every view of a turn counts from when the host started it", async () => {
  const host = createHost("desk", "desk", slowHarnesses(30, 10));
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const before = Date.now();
  await remote.send(id, "go");
  await until(() => words(host.chat(id).messages).includes("w10"));
  const late = remote.chat(id); // opened mid-turn
  await until(() => late.messages.length === 2);
  const started = host.chat(id).messages[0].metadata?.createdAt ?? 0;
  expect(started >= before && started < Date.now() - 50).toBe(true);
  expect(late.messages[0].metadata?.createdAt).toBe(started);
  // The reply carries its turn's settings from its first chunk, and its usage from its last.
  expect(late.messages[1].metadata?.permissionMode).toBe(host.sessions()[0].permissionMode);
  await until(() => late.status === "ready");
  expect(late.messages[1].metadata).toEqual(host.chat(id).messages[1].metadata);
  expect(late.messages[1].metadata?.usage).toBeDefined();
});

test("a turn stopped on the host ends on its mirror too", async () => {
  const host = createHost("desk", "desk", slowHarnesses(40, 10));
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "go");
  await until(() => words(chat.messages).includes("w5"));
  await remote.stop(id);
  await until(() => host.chat(id).status === "ready" && chat.status === "ready");
  await new Promise((resolve) => setTimeout(resolve, 100)); // the agent would have streamed on by now
  expect(words(chat.messages)).not.toContain("done");
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

test("an agent that streams on after its turn's reader went away is not broken by it", async () => {
  const failures: unknown[] = [];
  const late = defineHarness("late", () => ({
    async promptTurn(options) {
      startTurn(options, "late");
      const done = (async () => {
        for (let i = 0; i < 20; i++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          try {
            options.emit({ type: "text-delta", id: "t", delta: `w${i} ` });
          } catch (error) {
            failures.push(error); // Claude Code's adapter would lose its session here
          }
        }
        finishTurn(options.emit, { unified: "stop", raw: "stop" });
      })();
      options.emit({ type: "text-start", id: "t" });
      return { done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }), { builtinTools: { bash: claudeCodeTools.bash } });
  const host = createHost("desk", "desk", { "claude-code": { harness: late }, codex: { harness: late } });
  const id = await host.createSession("/work");
  await host.send(id, "go");
  await until(() => words(host.chat(id).messages).includes("w3"));
  await host.stop(id);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(host.chat(id).status).toBe("ready");
  expect(failures.map(String)).toEqual([]);
});

test("a device reads files only in the host's home folder and workspaces, and learns the host's address", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit, { address: "192.168.1.5" });
  const remote = await connect(there, "424242");
  expect(remote.address).toBe("192.168.1.5");
  let refused = "";
  await remote.readFile(`${host.home}/../../etc/passwd`).catch((error) => (refused = error.message));
  expect(refused).toContain("is outside desk's home folder and workspaces");
});

test("Retry from a device runs the failed turn again on the host: one user message there and on the mirror", async () => {
  const { harnesses } = failingOnce();
  const host = createHost("desk", "desk", harnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "fix it");
  await until(() => chat.status === "error" && host.chat(id).status === "error");
  await remote.regenerate(id);
  await until(() => chat.status === "ready" && words(chat.messages) === "echo: fix it");
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

/** `channel` with a phone network's delay on what it sends; equal delays keep the order. */
const delayed = (channel: Channel, ms = 30): Channel => ({ ...channel, send: (text) => void setTimeout(() => channel.send(text), ms) });

test("a turn that fails before a far mirror follows it reaches the mirror as its host has it: the same messages, failed, with the host's error", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, delayed(here), admit);
  const remote = await connect(delayed(there), "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "/fail");
  await until(() => host.chat(id).status === "error" && remote.sessions()[0]?.status === "error");
  await until(() => chat.status === "error" && JSON.stringify(chat.messages) === JSON.stringify(host.chat(id).messages));
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(chat.error?.message).toBe("The agent stopped: echo failed on purpose");
});

test("a mirror that opens a session after its turn failed shows the failure, and a reconnect keeps it", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  await remote.send(id, "/fail");
  await until(() => host.chat(id).status === "error" && remote.sessions()[0]?.status === "error");
  const chat = remote.chat(id);
  await until(() => chat.status === "error" && chat.messages.length === 2);
  expect(chat.error?.message).toBe("The agent stopped: echo failed on purpose");

  there.close();
  await until(() => remote.connection() === "reconnecting");
  const [near, far] = loopback();
  serve(host, near, admit);
  await remote.reconnect(far);
  await until(() => remote.connected());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([chat.status, chat.error?.message]).toEqual(["error", "The agent stopped: echo failed on purpose"]);
});
