// An agent's questions in the transcript: a card waiting (a choice with an other answer, several choices with a preview,
// free text, a secret), the same answered, one skipped, and a long one that wraps. Static messages over the preview host;
// pressing Send or Skip on a pending card shows the host refusing it (the preview answers nothing).
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import type { Question, QuestionState } from "../harness/question";
import { Conversation } from "./conversation";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";

const desk = previewHost();
const approach: Question = { id: "approach", header: "Approach", question: "Which approach should I take?", multiSelect: false, allowCustom: true, required: true, options: [
  { label: "Refactor first", description: "Clean up the module, then add the feature." },
  { label: "Add the feature", description: "Leave the module as it is.", preview: "export function feature() {\n  return true;\n}" },
] };
const checks: Question = { id: "checks", header: "Checks", question: "Which checks should run?", multiSelect: true, allowCustom: false, required: false, options: [
  { label: "Types", description: "Type-check the project." }, { label: "Lint" }, { label: "Tests", description: "Run the unit tests." },
] };
const branch: Question = { id: "branch", header: "Branch", question: "What should the branch be called?", options: [], multiSelect: false, allowCustom: true, required: true };
const token: Question = { id: "token", header: "Token", question: "Paste the API token to use.", options: [], multiSelect: false, allowCustom: true, required: true, secret: true };
const long: Question = { id: "long", header: "Strategy", question: "The generated API client drifted from the OpenAPI schema in packages/contracts in several endpoints; which of these should I do about it before the release?", multiSelect: false, allowCustom: true, required: true, options: [
  { label: "Regenerate the client from the schema and fix the call sites that no longer compile", description: "Safest, and the largest diff: every drifted endpoint changes at once." },
  { label: "Patch only the endpoints that drifted", description: "Smaller, and the rest stay as they are." },
] };

const asks = (id: string, state: QuestionState): AgentMessage => ({ id, role: "assistant", parts: [{ type: "text", text: "I need to know before I go on." }, { type: "data-question", id, data: state }] });
const messages: AgentMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Add the feature and open a branch." }] },
  asks("q1", { status: "pending", questions: [approach, checks, branch] }),
  { id: "u2", role: "user", parts: [{ type: "text", text: "Do it." }] },
  asks("q2", { status: "answered", questions: [approach, checks, branch], answers: { approach: "Refactor first", checks: ["Types", "Tests"], branch: "feat/ask" } }),
  asks("q3", { status: "answered", questions: [token], answers: {} }),
  asks("q4", { status: "cancelled", questions: [approach] }),
  asks("q5", { status: "pending", agent: "Audit the migrations", questions: [long] }),
  asks("q6", { status: "pending", questions: [token] }),
];
const host: Host = { ...desk, chat: () => ({ messages, status: "ready", error: undefined }), answerQuestion: async () => { throw new Error("The preview answers nothing."); } };
const session = signal<string>();
void host.createSession("/work").then(session.set);

mount(() => (
  <View class="flex-1 bg-background">
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
