// The stale-cache suggestion in the real conversation: a session whose prompt cache expired hours ago, under the real
// composer and tray (stale-cache.preview.tsx draws the notice outside any tray, which hides a tray that never shows it).
import { previewHost } from "../preview";
import "./conversation";
import { mount, signal, View } from "nsh";
import type { Host } from "../host";
import { Conversation } from "./conversation";

const desk = previewHost();
const expired = Date.now() - 3 * 3_600_000;
const host: Host = {
  ...desk,
  sessions: () => desk.sessions().map((session) => ({ ...session, agent: "claude-code", status: "ready", cache: { expiresAt: expired, tokens: 250_000 } })),
  compact: async () => {},
};
const session = signal<string>();
void desk.createSession("/work").then(session.set);

mount(() => (
  <View class="flex-1 bg-background">
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
