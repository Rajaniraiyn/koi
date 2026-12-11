// Test app for `lease.test.tsx`: a session on a host reached over a mirror (the sync wire, in memory), whose turn started one
// subagent run (`Task 0`) and one shell call, then waits. "Leases" reads what the mirror holds for its views.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { defineHarness, noHostTools, startTurn, subagentPart } from "../harness/define";
import { createHost } from "../host";
import { Button } from "../ui/button";
import { connect, serve } from "../sync";
import { loopback } from "../sync/loopback";
import { Conversation } from "./conversation";

const harness = defineHarness("lease", () => ({
  async promptTurn(options) {
    startTurn(options, "lease");
    const { emit } = options;
    emit({ type: "tool-call", toolCallId: "r0", toolName: "Agent", input: JSON.stringify({ description: "Task 0" }), providerExecuted: true });
    emit(subagentPart("r0", { status: "running", prompt: "Task 0" }));
    emit({ type: "text-start", id: "m" });
    emit({ type: "text-delta", id: "m", delta: "Working on it" });
    emit({ type: "text-end", id: "m" });
    emit({ type: "tool-input-start", id: "b1", toolName: "bash", providerExecuted: true });
    emit({ type: "tool-call", toolCallId: "b1", toolName: "bash", input: JSON.stringify({ command: "tail -f build.log" }), providerExecuted: true });
    emit({ type: "tool-result", toolCallId: "b1", toolName: "bash", result: { stdout: "building", stderr: "", interrupted: false } });
    const done = new Promise<void>(() => {});
    return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
  },
  state: () => ({}),
  close() {},
}));

const host = createHost("desk", "desk", { "claude-code": { harness }, codex: { harness } });
const [here, there] = loopback();
serve(host, here, () => "token");
const mirror = await connect(there, "token");
await mirror.addWorkspace("/work");
const session = await mirror.createSession("/work");
await mirror.send(session, "go");

const held = signal("");
mount(() => (
  <View class="flex-1 bg-background">
    <Button label="Leases" onPress={() => held.set(`leases ${JSON.stringify(mirror.leases())}`)} />
    <Text>{held()}</Text>
    <Conversation host={mirror} id={session} />
  </View>
));
