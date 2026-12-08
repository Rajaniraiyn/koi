// Test-only app: the delegated task panel for each way its machine can stand from this device (fakes, no real agent).
import { mount, signal, View } from "nsh";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { previewHost } from "../preview";
import { useRemoteHosts } from "../conversation/remotes";
import { DelegatedPanel } from "./delegated";

const record = (hostId: string, extra: object = {}): AgentMessage => ({
  id: "a",
  role: "assistant",
  parts: [
    { type: "dynamic-tool", toolName: "Task", toolCallId: "r", state: "output-available", input: {}, output: {} },
    { type: "data-subagent", id: "r", data: { status: "running", result: "Removed 3 worktrees", startedAt: Date.now(), description: "Clean worktrees", origin: "delegated", remote: { hostId, machineName: "raj on linux", os: "linux", sessionId: "c1" }, ...extra } },
  ],
});
const child: AgentMessage[] = [{ id: "c", role: "assistant", parts: [{ type: "text", text: "Child is live here" }] }];

const withChats = (host: Host, parent: AgentMessage[]): Host => ({ ...host, chat: (id) => ({ messages: id === "c1" ? child : parent, status: "ready", error: undefined }) });
const link = signal<"connected" | "offline">("offline");
const paired: Host = { ...previewHost({ name: "studio" }), id: "studio-id", connection: link };
useRemoteHosts((id) => (id === paired.id ? paired : undefined));

const mirrored = withChats({ ...previewHost({ name: "raj on linux" }), id: "desktop-install-id" }, [record("this")]);
const offline = withChats(previewHost({ name: "phone" }), [record("studio-id")]);
const unlisted = withChats(previewHost({ name: "phone" }), [record("nobody-id")]);
const olderHost = withChats(previewHost({ name: "phone" }), [record("nobody-id", { link: "paused" })]);

const Case = (props: { name: string; host: Host }) => (
  <View accessibilityLabel={props.name} class="h-64 border-(length:--hairline) border-border">
    <DelegatedPanel host={props.host} workspace="/work" session="s" panel={{ kind: "delegated", toolCallId: "r", hostId: "this", sessionId: "c1" }} />
  </View>
);

mount(() => (
  <View class="flex-1 bg-background">
    <Case name="Mirrored" host={mirrored} />
    <Case name="Offline" host={offline} />
    <Case name="Unlisted" host={unlisted} />
    <Case name="Older" host={olderHost} />
  </View>
));
