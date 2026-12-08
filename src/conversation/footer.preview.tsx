// A finished turn's footer: the files it changed and what it used, over the preview host (echo, no agent).
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import { Conversation } from "./conversation";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";

const desk = previewHost();
const messages = (): AgentMessage[] => [
  { id: "ask", role: "user", parts: [{ type: "text", text: "Rename the helper." }] },
  {
    id: "reply", role: "assistant",
    metadata: { harness: "claude-code", model: "claude-sonnet-5", costUsd: 0.08, durationMs: 42_000, usage: { inputTokens: 9_200, outputTokens: 1_200, totalTokens: 10_400 } },
    parts: [
      { type: "tool-edit", toolCallId: "e1", state: "output-available", input: { file_path: "/work/a.ts", old_string: "a\nb\nc", new_string: "a\nB\nc\nd" }, output: { filePath: "/work/a.ts", oldString: "a\nb\nc", newString: "a\nB\nc\nd", originalFile: null, structuredPatch: [], userModified: false, replaceAll: false } },
      { type: "text", text: "Done." },
    ],
  },
];
const host: Host = { ...desk, chat: () => ({ messages: messages(), status: "ready", error: undefined }) };
const session = signal<string>();
void host.createSession("/work").then(session.set);

mount(() => (
  <View class="flex-1 bg-background">
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
