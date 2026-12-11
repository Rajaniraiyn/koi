// A pending steer (with a screenshot) and a queued prompt, with the harness's ability to be interrupted toggled: the controls that send them at once.
import { previewHost } from "../preview";
// The app loads the conversation first: its modules import each other in that order.
import "./conversation";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { PendingSteers } from "./message";
import { QueueBar } from "./queue";

const desk = previewHost();
const queue = [{ id: "q1", text: "run the tests", images: 0 }, { id: "q2", text: "look at this", images: 1 }];
const host: Host = {
  ...desk,
  sessions: () => desk.sessions().map((session) => ({ ...session, queue })),
  interrupt: async (_session, id) => void calls.update((all) => [...all, id]),
  unqueue: async (_session, id) => void calls.update((all) => [...all, `send ${id}`]),
};
const calls = signal<string[]>([]);
// The steer carries a screenshot, drawn over its words as a prompt's files are.
const shot = { type: "file" as const, mediaType: "image/png", filename: "shot.png", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" };
const messages: AgentMessage[] = [{ id: "reply", role: "assistant", parts: [{ type: "data-steer", id: "s1", data: { text: "stop that and do this", files: [shot] } }] }];
const session = signal<string>();
void desk.createSession("/work").then(session.set);
const interruptible = signal(true);
const live = signal(true);

mount(() => (
  <View class="flex-1 gap-4 bg-background p-4">
    <View class="flex-row gap-2">
      <Button onPress={() => interruptible.update((on) => !on)}><Text class="text-foreground">{interruptible() ? "Harness can interrupt" : "Harness cannot interrupt"}</Text></Button>
      <Button onPress={() => live.update((on) => !on)}><Text class="text-foreground">{live() ? "Turn running" : "Turn over"}</Text></Button>
    </View>
    <PendingSteers messages={messages} live={live()} onInterrupt={interruptible() ? async (steer) => void calls.update((all) => [...all, steer]) : undefined} />
    <If when={session()}>{(id) => <QueueBar host={host} session={id()} busy={live()} interruptible={interruptible()} onError={() => {}} />}</If>
    <Text class="text-foreground">{`calls: ${calls().join(",")}`}</Text>
  </View>
));
