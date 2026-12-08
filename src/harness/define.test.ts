import { HarnessCapabilityUnsupportedError } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { claudeCodeTools } from "./claude-tools";
import { adapterTurn, promptContent } from "./define";
import { echo } from "./echo";
import { toolNamer } from "./tools";

test("a session reports the agent's own title, the latest at once to a later listener, each change once", async () => {
  const session = await echo.doStart({ sessionId: "s" } as Parameters<typeof echo.doStart>[0]);
  const seen: string[] = [];
  session.observeTitle((title) => seen.push(title));
  for (const prompt of ["/rename Fix login", "/rename Fix login", "/rename  Fix signup "]) await session.doPromptTurn({ prompt, emit: () => {}, tools: [], skills: [] });
  expect(seen).toEqual(["Fix login", "Fix signup"]);
  const late: string[] = [];
  session.observeTitle((title) => late.push(title));
  expect(late).toEqual(["Fix signup"]);
});

test("a session resumes only its own harness's state, and says what it cannot do with the AI SDK's error", async () => {
  const resumeFrom = { type: "resume-session", harnessId: "codex", specificationVersion: "harness-v1", data: {} } as const;
  await expect(Promise.resolve(echo.doStart({ sessionId: "s", resumeFrom } as Parameters<typeof echo.doStart>[0]))).rejects.toThrow();
  const session = await echo.doStart({ sessionId: "s" } as Parameters<typeof echo.doStart>[0]);
  const error = await Promise.resolve(session.doCompact()).then(() => undefined, (error: unknown) => error);
  expect(HarnessCapabilityUnsupportedError.isInstance(error)).toBe(true);
});

test("a harness refuses unsupported tool restrictions and turn continuations before opening a session", async () => {
  type Start = Parameters<typeof echo.doStart>[0];
  const continueFrom = { type: "continue-turn", harnessId: echo.harnessId, specificationVersion: "harness-v1", data: {} } as const;
  const resumeFrom = { type: "resume-session", harnessId: echo.harnessId, specificationVersion: "harness-v1", data: {}, continueFrom } as const;
  const builtinToolFiltering = { mode: "deny", toolNames: ["bash"] } satisfies NonNullable<Start["builtinToolFiltering"]>;
  for (const options of [{ continueFrom }, { resumeFrom }, { builtinToolFiltering }]) {
    const error = await Promise.resolve(echo.doStart({ sessionId: "s", ...options } as Start)).then(() => undefined, (error: unknown) => error);
    expect(HarnessCapabilityUnsupportedError.isInstance(error)).toBe(true);
  }
});

test("a prompt is text, or text and inline images", () => {
  expect(promptContent("hi")).toBe("hi");
  expect(promptContent({ role: "user", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] })).toBe("a\n\nb");
  expect(promptContent({ role: "user", content: [{ type: "text", text: "see" }, { type: "image", image: "data:image/png;base64,AAAA" }, { type: "file", data: "BBBB", mediaType: "image/jpeg" }] })).toEqual([
    { type: "text", text: "see" },
    { type: "image", data: "AAAA", mediaType: "image/png" },
    { type: "image", data: "BBBB", mediaType: "image/jpeg" },
  ]);
  expect(() => promptContent({ role: "user", content: [{ type: "file", data: "CCCC", mediaType: "application/pdf" }] })).toThrow();
});

test("a runtime's tool is named by its harness key, and one the harness does not declare is dynamic", () => {
  const name = toolNamer(claudeCodeTools);
  expect(name("Bash")).toEqual({ toolName: "bash", nativeName: "Bash", dynamic: false });
  expect(name("TodoWrite")).toEqual({ toolName: "TodoWrite", nativeName: "TodoWrite", dynamic: false });
  expect(name("mcp__x__y")).toEqual({ toolName: "mcp__x__y", nativeName: "mcp__x__y", dynamic: true });
});

test("an adapter's turn ends once: stopped by the host it is interrupted, the agent told to stop, and what it sends after dropped", async () => {
  const parts: string[] = [];
  const host = new AbortController();
  const turn = adapterTurn({ prompt: "x", tools: [], skills: [], abortSignal: host.signal, emit: (part) => void parts.push(part.type) });
  let told = 0;
  host.abort();
  // Stopped before the adapter said how: the agent is told all the same.
  turn.onStop(() => told++);
  turn.emit({ type: "text-start", id: "t" });
  turn.fail(new Error("late"));
  await turn.done;
  expect(told).toBe(1);
  expect(parts).toEqual(["finish-step", "finish"]);
  expect(turn.ended).toBe(true);
});

test("an adapter's turn refuses the steers the agent has not taken in when it ends, and tells the stop which they were", async () => {
  const outcome = (steered: Promise<void>) => steered.then(() => "taken", () => "refused");
  const stop = new AbortController();
  const turn = adapterTurn({ prompt: "", tools: [], skills: [], emit: () => {}, abortSignal: stop.signal });
  let unread: string[] = [];
  turn.onStop((ids) => (unread = ids));
  const [read, ignored] = [outcome(turn.steer("a")), outcome(turn.steer("b"))];
  turn.took("a");
  expect(turn.unread).toBe(1);
  stop.abort();
  expect([await read, await ignored]).toEqual(["taken", "refused"]);
  expect(unread).toEqual(["b"]);
  // Ended, a steer is refused at once.
  expect(await outcome(turn.steer("c"))).toBe("refused");

  // A turn that finishes or fails refuses its unread steers too.
  const failing = adapterTurn({ prompt: "", tools: [], skills: [], emit: () => {} });
  const late = outcome(failing.steer("d"));
  failing.fail(new Error("gone"));
  expect(await late).toBe("refused");

  // A steer the agent refuses is refused alone, and the rest stay unread.
  const refusing = adapterTurn({ prompt: "", tools: [], skills: [], emit: () => {} });
  const [no, kept] = [outcome(refusing.steer("e")), refusing.steer("f")];
  refusing.refuse("e", new Error("no"));
  expect(await no).toBe("refused");
  expect(refusing.unreadIds()).toEqual(["f"]);
  refusing.took("f");
  await kept;
});
