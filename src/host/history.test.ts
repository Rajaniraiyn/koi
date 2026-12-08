import type { HarnessV1Prompt } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { handoffPrompt } from "./history";
import type { AgentMessage } from "./messages";

test("a harness handoff keeps attachments and steering in order while recording tools as text", async () => {
  const image = "data:image/png;base64,AA==";
  const file = "data:text/plain;base64,YQ==";
  const history: AgentMessage[] = [
    { id: "prompt", role: "user", parts: [
      { type: "text", text: "Earlier prompt" },
      { type: "file", mediaType: "image/png", url: image },
      { type: "text", text: "About this image" },
    ] },
    { id: "reply", role: "assistant", parts: [
      { type: "text", text: "Before steering" },
      { type: "dynamic-tool", toolName: "read", toolCallId: "a", state: "output-available", input: { path: "notes" }, output: "text" },
      { type: "steering-message", id: "steer", parts: [
        { type: "file", mediaType: "text/plain", url: file, filename: "notes.txt" },
        { type: "text", text: "Use this file instead" },
      ] },
      { type: "dynamic-tool", toolName: "pending", toolCallId: "b", state: "input-available", input: {} },
      { type: "dynamic-tool", toolName: "write", toolCallId: "c", state: "output-denied", input: "notes", approval: { id: "denied", approved: false } },
      { type: "dynamic-tool", toolName: "stat", toolCallId: "d", state: "output-error", input: undefined, errorText: "Not found" },
      { type: "text", text: "After steering" },
    ] },
  ];
  const text = (value: string) => ({ type: "text", text: value });
  const next: HarnessV1Prompt = {
    role: "user",
    content: [{ type: "text", text: "New text" }, { type: "file", mediaType: "text/plain", data: file, filename: "final.txt" }],
  };
  expect(await handoffPrompt(history, next)).toEqual({
    role: "user",
    content: [
      text("The following transcript is prior conversation context. Continue with the new user message after it."),
      text("Prior user message"), text("Earlier prompt"), { type: "image", image, mediaType: "image/png" }, text("About this image"),
      text("Prior assistant message"), text('Before steering\n\nTool read: {"input":{"path":"notes"},"output":"text"}'),
      text("Prior user message"), { type: "file", data: file, mediaType: "text/plain", filename: "notes.txt" }, text("Use this file instead"),
      text("Prior assistant message"), text('Tool write: {"input":"notes","output":"Denied"}\n\nTool stat: {"output":"Not found"}\n\nAfter steering'),
      text("New user message"), ...next.content,
    ],
  });
});

test("empty and system-only transcript parts leave the next prompt in its original shape", async () => {
  const history: AgentMessage[] = [
    { id: "system", role: "system", parts: [{ type: "text", text: "Internal instructions" }] },
    { id: "user", role: "user", parts: [{ type: "text", text: "" }] },
    { id: "assistant", role: "assistant", parts: [{ type: "steering-message", id: "empty", parts: [] }] },
  ];
  expect(await handoffPrompt(history, "hello")).toBe("hello");
});
