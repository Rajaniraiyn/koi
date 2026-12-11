// Pending interactions over the real conversation and composer, on static messages that answers change as the host's
// would: one permission, a question of each kind, a subagent's permission and question, a mix of four stacked. The
// scenario buttons set the messages; the mode buttons set the real setting (`pending-mode.ts`). `resolved` lists what
// was answered, in order, so a test reads what a press did; the composer's draft is the conversation's own.
import { previewHost } from "../preview";
import "../conversation/conversation";
import { isToolUIPart } from "ai";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Conversation } from "../conversation/conversation";
import type { ApprovalDecision, Host } from "../host";
import type { Question, QuestionState } from "../harness/question";
import type { AgentMessage, AgentPart } from "../host/messages";
import { pendingMode } from "./pending-mode";

const choice: Question = { id: "approach", header: "Approach", question: "Which approach should I take?", multiSelect: false, allowCustom: true, required: true, options: [
  { label: "Refactor first", description: "Clean up the module, then add the feature." },
  { label: "Add the feature", description: "Leave the module as it is." },
] };
const several: Question = { id: "checks", header: "Checks", question: "Which checks should run?", multiSelect: true, allowCustom: false, required: false, options: [
  { label: "Types" }, { label: "Lint" }, { label: "Tests" },
] };
const text: Question = { id: "branch", header: "Branch", question: "What should the branch be called?", options: [], multiSelect: false, allowCustom: true, required: true };
const secret: Question = { id: "token", header: "Token", question: "Paste the API token to use.", options: [], multiSelect: false, allowCustom: true, required: true, secret: true };

const user = (id: string, say: string): AgentMessage => ({ id, role: "user", parts: [{ type: "text", text: say }] });
const bash = (id: string, command: string, parent?: string): AgentPart => ({
  type: "tool-bash", toolCallId: id, state: "approval-requested", input: { command },
  approval: { id: `approval-${id}`, requestReason: undefined },
  ...(parent ? { callProviderMetadata: { koi: { parentToolCallId: parent } } } : {}),
});
const ask = (id: string, questions: Question[], agent?: string): AgentPart => ({ type: "data-question", id, data: { status: "pending", questions, ...(agent ? { agent } : {}) } satisfies QuestionState });
const agent = (id: string, description: string): AgentPart[] => [
  { type: "tool-Agent", toolCallId: id, state: "input-available", input: { description, prompt: description, subagent_type: "general-purpose" } },
  { type: "data-subagent", id, data: { status: "running", startedAt: 0, description, background: true } },
];
const reply = (id: string, ...parts: AgentPart[]): AgentMessage => ({ id, role: "assistant", parts: [{ type: "text", text: "Working on it." }, ...parts] });

export const scenarios: Record<string, () => AgentMessage[]> = {
  permission: () => [user("u", "Run the tests"), reply("r", bash("b1", "npm test"))],
  choice: () => [user("u", "Add it"), reply("r", ask("q1", [choice]))],
  multi: () => [user("u", "Add it"), reply("r", ask("q1", [several]))],
  text: () => [user("u", "Add it"), reply("r", ask("q1", [text]))],
  secret: () => [user("u", "Add it"), reply("r", ask("q1", [secret]))],
  "subagent permission": () => [user("u", "Audit"), reply("r", ...agent("run1", "Audit the migrations"), bash("b1", "rm -rf build", "run1"))],
  "subagent question": () => [user("u", "Audit"), reply("r", ...agent("run1", "Audit the migrations"), ask("q1", [choice], "Audit the migrations"))],
  mix: () => [user("u", "Do it all"), reply("r", bash("b1", "npm test"), ...agent("run1", "Audit the migrations"), ask("q1", [choice], "Audit the migrations"), bash("b2", "git push", "run1"), ask("q2", [text]))],
};

const desk = previewHost();
const messages = signal<AgentMessage[]>(scenarios.permission());
const resolved = signal<string[]>([]);
/** The message's pending part with `id` as answered, every other part kept. */
const settle = (id: string, change: (part: AgentPart) => AgentPart) => {
  resolved.update((all) => [...all, id]);
  const idOf = (part: AgentPart) => (part.type === "data-question" ? part.id : isToolUIPart(part) ? part.approval?.id : undefined);
  messages.update((all) => all.map((message) => ({ ...message, parts: message.parts.map((part) => (idOf(part) === id ? change(part) : part)) })));
};
const host: Host = {
  ...desk,
  chat: () => ({ get messages() { return messages(); }, status: "ready", error: undefined }),
  approve: async (_session: string, id: string, decision: ApprovalDecision) =>
    settle(id, (part): AgentPart => {
      if (part.type !== "tool-bash" || part.state !== "approval-requested") return part;
      const { type, toolCallId, input, approval } = part;
      return decision === "deny"
        ? { type, toolCallId, input, state: "output-denied", approval: { ...approval, approved: false } }
        : { type, toolCallId, input, state: "output-available", output: { stdout: "done", stderr: "", interrupted: false }, approval: { ...approval, approved: true } };
    }),
  answerQuestion: async (_session: string, id: string, answer) =>
    settle(id, (part) => (part.type === "data-question" ? { ...part, data: { ...part.data, status: "answers" in answer ? "answered" : "cancelled", answers: "answers" in answer ? answer.answers : undefined } } : part)),
};
const session = signal<string>();
void desk.createSession("/work").then(session.set);

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row flex-wrap gap-1 p-1">
      <Each of={Object.keys(scenarios)} key={(name) => name}>
        {(name) => <Button accessibilityLabel={`Scenario ${name()}`} onPress={() => (resolved.set([]), messages.set(scenarios[name()]()))}><Text class="text-xs text-foreground">{name()}</Text></Button>}
      </Each>
      <Button accessibilityLabel="Raise subagent question" onPress={() => messages.update((all) => all.map((message, at) => (at === all.length - 1 ? { ...message, parts: [...message.parts, ...agent("late", "Review the diff"), ask("late-q", [choice], "Review the diff")] } : message)))}><Text class="text-xs text-foreground">raise</Text></Button>
      <Button accessibilityLabel="Mode pinned" onPress={() => pendingMode.set("pinned")}><Text class="text-xs text-foreground">{pendingMode() === "pinned" ? "pinned (on)" : "pinned"}</Text></Button>
      <Button accessibilityLabel="Mode replace" onPress={() => pendingMode.set("replace")}><Text class="text-xs text-foreground">{pendingMode() === "replace" ? "replace (on)" : "replace"}</Text></Button>
      <Text class="text-xs text-foreground">{`resolved: ${resolved().join(",")}`}</Text>
    </View>
    <View class="flex-1">
      <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
    </View>
  </View>
));
