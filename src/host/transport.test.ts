import { expect, test } from "nsh/test";
import { defineHarness, finishTurn, noHostTools, startTurn } from "../harness/define";
import { echoHarnesses, until } from "../sync/testing";
import { createHost } from ".";
import { parentOf, subagentsIn } from "./messages";
import { errorText } from "./transport";

test("a failed tool's error is a short message, never its data", () => {
  expect(errorText("String to replace not found in file.")).toBe("String to replace not found in file.");
  expect(errorText({ error: "Connection closed" })).toBe("Connection closed");
  expect(errorText({ message: "Timed out" })).toBe("Timed out");
  expect(errorText({ output: "# tsllvm", exitCode: 2, status: "failed" })).toBe("The tool failed");
  expect(errorText(["a"])).toBe("The tool failed");
  expect(errorText("  ")).toBe("The tool failed");
});

test("a call the user denied ends as the SDK's denied call, not as a failed one", async () => {
  const host = createHost("desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "hi");
  const bash = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => bash()?.state === "approval-requested");
  await host.approve(id, "a", "deny");
  await until(() => chat.status === "ready");
  expect(bash()?.state).toBe("output-denied");
});

test("a subagent's steps are the reply's parts under its call, and its run a data part kept whole", async () => {
  const host = createHost("desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/agents");
  const parts = () => chat.messages.at(-1)?.parts ?? [];
  const asking = () => parts().find((part) => part.type === "tool-bash" && part.toolCallId === "b1" && part.state === "approval-requested");
  // Its command asks under it, as the main agent's would.
  await until(() => asking() !== undefined);
  const call = asking();
  expect(call && parentOf(call)).toBe("a1");
  await host.approve(id, "b1", "allow");
  await until(() => chat.status === "ready");
  const message = chat.messages.at(-1);
  if (!message) throw new Error("no reply");
  expect(message.parts.filter((part) => parentOf(part) === "a1").map((part) => part.type)).toEqual(["tool-read", "text", "tool-bash"]);
  const [claude, codex] = subagentsIn(message);
  expect(claude.info).toMatchObject({ status: "done", description: "Find the login bug", agentType: "Explore", usage: { totalTokens: 4200, toolUses: 2 } });
  expect(claude.info?.result).toBe("The login API answers **401**: the token is not sent.");
  expect(claude.info?.endedAt).toBeGreaterThanOrEqual(claude.info?.startedAt ?? Infinity);
  expect(codex.info).toMatchObject({ status: "done", result: "All tests pass." });
  expect(codex.steps.map((part) => part.type)).toEqual(["tool-bash", "text"]);
  // One part a run, replaced in place.
  expect(message.parts.filter((part) => part.type === "data-subagent").length).toBe(2);
});

test("a part about a call or a text the reply never started cannot end the turn short", async () => {
  // A result for a call this reply never saw, an approval before its call, words after their text ended: each would
  // fail the AI SDK's whole turn ("No tool invocation found"), every word after it lost.
  const stray = defineHarness("stray", () => ({
    async promptTurn(options) {
      const { emit } = options;
      startTurn(options, "stray");
      emit({ type: "text-start", id: "t" });
      emit({ type: "text-delta", id: "t", delta: "before " });
      emit({ type: "tool-result", toolCallId: "ghost", toolName: "bash", result: { stdout: "x", stderr: "", interrupted: false }, isError: false });
      emit({ type: "tool-input-delta", id: "nobody", delta: "{" });
      emit({ type: "text-delta", id: "t", delta: "after" });
      emit({ type: "text-end", id: "t" });
      emit({ type: "text-delta", id: "late", delta: "late" });
      emit({ type: "tool-approval-request", approvalId: "q", toolCallId: "asked" });
      let answer!: () => void;
      const done = new Promise<void>((resolve) => (answer = resolve)).then(() => finishTurn(emit, { unified: "stop", raw: "stop" }));
      return { done, submitToolApproval: async () => answer(), submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  const host = createHost("desk", { "claude-code": { harness: stray }, codex: { harness: stray } });
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "go");
  const parts = () => chat.messages.at(-1)?.parts ?? [];
  // The approval stands on a call of its own, and is answered.
  await until(() => parts().some((part) => part.type === "dynamic-tool" && part.state === "approval-requested"));
  await host.approve(id, "q", "allow");
  await until(() => chat.status !== "submitted" && chat.status !== "streaming");
  expect(chat.status).toBe("ready");
  expect(parts().flatMap((part) => (part.type === "text" ? [part.text] : []))).toEqual(["before after", "late"]);
  expect(parts().find((part) => "toolCallId" in part && part.toolCallId === "ghost")).toMatchObject({ state: "output-available" });
});
