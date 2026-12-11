// Test app for `lease.test.tsx`: a session whose turn started one subagent run (`Task 0`) and one shell call, then waits, on a host
// that counts the leases its views take (`retainRun`, `retainOutput`). "Leases" reads them. What a mirror does with them is
// `sync/views.test.ts`'s.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { defineHarness, noHostTools, startTurn, subagentPart } from "../harness/define";
import { createHost, type Host } from "../host";
import { Button } from "../ui/button";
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

const held = { runs: new Set<string>(), outputs: new Set<string>() };
const real = createHost("desk", "desk", { "claude-code": { harness }, codex: { harness } });
const host: Host = new Proxy(real, {
  get(target, key) {
    if (key === "retainRun") return (_session: string, run: string) => (held.runs.add(run), () => void held.runs.delete(run));
    if (key === "retainOutput") return (_session: string, tool: string) => (held.outputs.add(tool), () => void held.outputs.delete(tool));
    const value: unknown = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
await real.addWorkspace("/work");
const session = await real.createSession("/work");
await real.send(session, "go");

const said = signal("");
mount(() => (
  <View class="flex-1 bg-background">
    <Button label="Leases" onPress={() => said.set(`leases ${JSON.stringify({ chats: 1, runs: held.runs.size, outputs: held.outputs.size })}`)} />
    <Text>{said()}</Text>
    <Conversation host={host} id={session} />
  </View>
));
