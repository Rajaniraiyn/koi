// Every transcript pattern on four sheets, over static mock messages (no agent, nothing billed): the turns as the
// conversation draws them (prompt, reply, pending steers), without the composer, so a screenshot shows the thread alone.
//   Rows    one call; several (a group) closed and open; a thought; a failed call; long and mono titles; an edit's diff
//           open; the files-changed and usage line; a short turn
//   Agents  one subagent (its row opens its panel); several, opened; a delegated mix
//   Live    a streaming turn: narration, a thinking step, a running call in a group, a running subagent, a steer taken
//           mid-turn and one still waiting, "Working for …"
//   Sender  a prompt another agent sent (its harness mark and its session's title above the bubble, pressing it opens that
//           session; one whose session is gone), then the user's own, which shows none
//   Long    a long turn: narration between groups, a steer, a failed command, edits, the footer
import { previewHost } from "../preview";
import { mount, Scroll, signal, Text, View } from "nsh";
import { Button } from "../ui/button";
import type { Host } from "../host";
import type { AgentMessage, AgentPart } from "../host/messages";
import { requested } from "../panels";
import { serveIntents } from "../app/intent";
import { shown as opened } from "../app/nav";
import { disclosure } from "./disclosure";
import { PendingSteers, Prompt } from "./message";
import { ToolScope } from "./scope";
import { TurnReply } from "./turn";
import { turnsOf } from "./turns";

const start = Date.now() - 4 * 60_000;
const at = (seconds: number) => start + seconds * 1000;
const say = (text: string): AgentPart => ({ type: "text", text });
const think = (text: string, streaming = false): AgentPart => ({ type: "reasoning", text, state: streaming ? "streaming" : "done" });
const ask = (id: string, text: string): AgentMessage => ({ id, role: "user", parts: [say(text)] });
const metadata = { harness: "claude-code", model: "claude-sonnet-5", costUsd: 0.21, durationMs: 94_000, usage: { inputTokens: 48_200, outputTokens: 3_400, totalTokens: 51_600 } } as const;

const bash = (id: string, command: string, stdout = "ok", exitCode = 0, parent?: string): AgentPart => ({
  type: "tool-bash", toolCallId: id, state: "output-available", input: { command }, output: { stdout, stderr: "", interrupted: false, ...(exitCode ? { exitCode } : {}) },
  ...(parent ? { callProviderMetadata: { koi: { parentToolCallId: parent } } } : {}),
} as AgentPart);
const running = (id: string, command: string, parent?: string): AgentPart => ({
  type: "tool-bash", toolCallId: id, state: "input-available", input: { command },
  ...(parent ? { callProviderMetadata: { koi: { parentToolCallId: parent } } } : {}),
} as AgentPart);
const read = (id: string, path: string, parent?: string): AgentPart => ({
  type: "tool-read", toolCallId: id, state: "output-available", input: { file_path: path },
  output: { type: "text", file: { filePath: path, content: "export const x = 1;\nexport const y = 2;", numLines: 2, startLine: 1, totalLines: 2 } },
  ...(parent ? { callProviderMetadata: { koi: { parentToolCallId: parent } } } : {}),
} as AgentPart);
const grep = (id: string, pattern: string): AgentPart => ({
  type: "tool-grep", toolCallId: id, state: "output-available", input: { pattern }, output: { mode: "files_with_matches", numFiles: 2, filenames: ["src/a.ts", "src/b.ts"] },
} as AgentPart);
const edit = (id: string, path: string, before: string, after: string): AgentPart => ({
  type: "tool-edit", toolCallId: id, state: "output-available", input: { file_path: path, old_string: before, new_string: after },
  output: { filePath: path, oldString: before, newString: after, originalFile: null, structuredPatch: [], userModified: false, replaceAll: false },
} as AgentPart);
const failed = (id: string, path: string): AgentPart => ({
  type: "tool-edit", toolCallId: id, state: "output-error", input: { file_path: path, old_string: "cwd()", new_string: "here" }, errorText: "String to replace not found in file.",
} as AgentPart);
const agent = (id: string, description: string, info: Record<string, unknown>, steps: AgentPart[] = []): AgentPart[] => [
  { type: "dynamic-tool", toolName: "Task", toolCallId: id, state: info.status === "done" ? "output-available" : "input-available", input: { description, prompt: `${description}.` }, ...(info.status === "done" ? { output: "done" } : {}) } as AgentPart,
  ...steps,
  { type: "data-subagent", id, data: { status: "running", startedAt: at(0), description, prompt: `${description}.`, ...info } } as AgentPart,
];

const longCommand = [
  "docker run --rm -it -v \"$PWD:/src\" -w /src -e RUST_LOG=debug -e DATABASE_URL=postgres://koi:koi@localhost:5432/koi \\",
  "  ghcr.io/example/builder:latest cargo test --workspace --all-features -- --nocapture --test-threads=1 \\",
  "  integration::login integration::logout integration::refresh integration::session_expiry \\",
  "  && echo done",
].join("\n");
const hugeBefore = Array.from({ length: 120 }, (_, n) => `export const field${n} = { name: "field${n}", type: "string" };`).join("\n");
const hugeAfter = Array.from({ length: 140 }, (_, n) => `export const field${n} = { name: "field${n}", type: "${n % 3 ? "string" : "number"}", optional: ${n % 2 === 0} };`).join("\n");

const sheets: Record<string, { status: "ready" | "streaming"; messages: AgentMessage[]; open?: string[]; closed?: string[] }> = {
  Rows: {
    status: "ready",
    open: ["log:o-r1", "o-e1"], closed: ["log:closed-r:thought:0"],
    messages: [
      ask("short", "Where does the loader read its config?"),
      { id: "short-r", role: "assistant", parts: [say("From `config.json` in the working folder.")] },
      ask("one", "Run the tests."),
      { id: "one-r", role: "assistant", parts: [bash("one-b", "bun test", "42 pass"), say("All 42 pass.")] },
      ask("closed", "Check both loaders (a group, closed)."),
      { id: "closed-r", role: "assistant", parts: [think("The loaders are in src. Read both, then grep for cwd."), read("c-r1", "/work/src/config.ts"), read("c-r2", "/work/src/loader.ts"), grep("c-g1", "process.cwd"), say("Both read from `process.cwd()`.")] },
      ask("opened", "The same group, open, with an edit's diff open."),
      { id: "opened-r", role: "assistant", metadata, parts: [read("o-r1", "/work/src/config.ts"), bash("o-b1", "bun test config", "3 pass"), edit("o-e1", "/work/src/loader.ts", "const root = process.cwd();\nload(root);", "const root = new URL(\".\", import.meta.url);\nload(root);\nwatch(root);"), say("The loader now reads its config beside itself.")] },
      ask("fail", "Fix the path (a failed edit, long and mono titles)."),
      {
        id: "fail-r", role: "assistant", metadata, parts: [
          failed("f-e1", "/work/src/loader.ts"),
          bash("f-b1", "cd packages/server && RUST_LOG=debug cargo test --workspace --all-features -- --nocapture --test-threads=1 integration::login", "test result: FAILED", 101),
          read("f-r1", "/work/src/features/authentication/providers/oauth/callbacks/handle-the-redirect-from-the-identity-provider.ts"),
          edit("f-e2", "/work/src/loader.ts", "process.cwd()", "here()"),
          say("Fixed the path; the login test still fails, on its own."),
        ],
      },
    ],
  },
  Agents: {
    status: "ready",
    open: ["agents:m1"],
    messages: [
      ask("one", "Find the login bug (one subagent)."),
      { id: "one-r", role: "assistant", metadata, parts: [...agent("a1", "Find the login bug", { status: "done", endedAt: at(48), result: "The token is not sent with the request.", usage: { totalTokens: 9_800 } }, [read("a1-r", "/work/src/login.ts", "a1"), bash("a1-b", "curl localhost:3000/api/login", "401", 0, "a1")]), say("The login API answers 401: the token is not sent.")] },
      ask("opened", "The same, open."),
      { id: "opened-r", role: "assistant", parts: [...agent("a2", "Audit the API routes", { status: "done", endedAt: at(70), result: "Three routes skip the auth check.", usage: { totalTokens: 14_200 } }), say("Three routes skip the auth check.")] },
      ask("many", "Split the review (several subagents)."),
      {
        id: "many-r", role: "assistant", parts: [
          say("Splitting the review three ways."),
          ...agent("m1", "Review the parser", { status: "done", endedAt: at(60), result: "No issues." }),
          ...agent("m2", "Review the loader", { status: "done", endedAt: at(90), result: "One unused import." }),
          ...agent("m3", "Review the server", { status: "failed", endedAt: at(30), error: "The server folder is missing." }),
          say("Two reviews are clean; the server one failed."),
        ],
      },
    ],
  },
  Live: {
    status: "streaming",
    messages: [
      ask("done", "Check the docs."),
      { id: "done-r", role: "assistant", parts: [read("d-r1", "/work/README.md"), say("The docs are current.")] },
      ask("live", "Fix the login bug and review the routes."),
      {
        id: "live-r", role: "assistant", parts: [
          say("Looking at the login flow first."),
          read("l-r1", "/work/src/login.ts"),
          read("l-r2", "/work/src/session.ts"),
          { type: "steering-message", id: "s1", parts: [{ type: "text", text: "Also check the logout route." }] } as AgentPart,
          say("Checking logout too. Starting a review of the routes in the background."),
          ...agent("lv1", "Review the routes", { summary: "Reading src/routes/auth.ts" }, [read("lv1-r", "/work/src/routes/auth.ts", "lv1")]),
          think("The token is set after the redirect, so the first request has none."),
          bash("l-b1", "bun test login", "1 fail", 1),
          running("l-b2", "bun test logout"),
          { type: "data-steer", id: "s2", data: { text: "Skip the e2e suite." } } as AgentPart,
        ],
      },
    ],
  },
  Sender: { status: "ready", messages: [] },
  Long: {
    status: "ready",
    messages: [
      ask("long", "Move the config loader to its own package."),
      {
        id: "long-r", role: "assistant", metadata, parts: [
          say("I'll map where the loader is used first."),
          grep("g1", "loadConfig"), read("g-r1", "/work/src/app.ts"), read("g-r2", "/work/src/cli.ts"), read("g-r3", "/work/src/server.ts"), read("g-r4", "/work/src/worker.ts"),
          say("Four callers. Creating the package now."),
          bash("g-b1", "mkdir -p packages/config/src"), edit("g-e1", "/work/packages/config/src/index.ts", "", "export function loadConfig() {}"),
          edit("g-e2", "/work/src/app.ts", "./config", "@app/config"), edit("g-e3", "/work/src/cli.ts", "./config", "@app/config"),
          { type: "steering-message", id: "ls1", parts: [{ type: "text", text: "Keep the old import working for now." }] } as AgentPart,
          say("Keeping a re-export at the old path."),
          edit("g-e4", "/work/src/config.ts", "export function loadConfig() {}", "export { loadConfig } from \"@app/config\";"),
          bash("g-b2", "bun test", "1 fail", 1),
          think("The worker imports the default export. Switch it to the named one."),
          edit("g-e5", "/work/src/worker.ts", "import load from", "import { loadConfig as load } from"),
          bash("g-b3", "bun test", "48 pass"),
          say("Done: the loader lives in `packages/config`, the old path re-exports it, and all 48 tests pass."),
        ],
      },
    ],
  },
  Big: {
    status: "ready",
    open: ["big-e1"],
    messages: [
      ask("big", "Long content: a multi-line command, a long path, a huge diff."),
      {
        id: "big-r", role: "assistant", parts: [
          bash("big-b1", longCommand, Array.from({ length: 80 }, (_, n) => `line ${n + 1}: ${"output ".repeat(12)}`).join("\n")),
          read("big-r1", "/work/src/features/authentication/providers/oauth/callbacks/handle-the-redirect-from-the-identity-provider.ts"),
          edit("big-e1", "/work/src/generated/schema.ts", hugeBefore, hugeAfter),
          say("Regenerated the schema."),
        ],
      },
    ],
  },
};
const names = Object.keys(sheets);

const desk = previewHost();
serveIntents((id) => (id === desk.id ? host : undefined));
const ids = signal<string[]>([]);
const sheetOf = (session: string) => sheets[names[ids().indexOf(session)] ?? ""];
const host: Host = { ...desk, chat: (session) => ({ messages: sheetOf(session)?.messages ?? [], status: sheetOf(session)?.status ?? "ready", error: undefined }) };
void Promise.all(names.map(() => host.createSession("/work"))).then((made) => {
  made.forEach((session, index) => {
    const choices = disclosure({ host, session });
    sheets[names[index]].open?.forEach((key) => choices.choose(key, true));
    sheets[names[index]].closed?.forEach((key) => choices.choose(key, false));
  });
  // The Sender sheet: a prompt a session of this machine sent (its title is read live), one from a session that is gone, the user's own.
  const sender = made[0];
  void host.send(sender, "Plan the loader move").then(() => {
    const from = (id: string, session: string, text: string): AgentMessage => ({
      id, role: "user", parts: [say(text)], metadata: { origin: { host: host.id, session, agent: "claude-code", model: "claude-sonnet-5" } },
    });
    sheets.Sender.messages = [
      from("sd-1", sender, "Review src/loader.ts and report what is left to move."),
      { id: "sd-1r", role: "assistant", parts: [say("Two call sites still import the old path.")] },
      from("sd-2", "gone", "Run the tests again."),
      { id: "sd-2r", role: "assistant", parts: [say("All 48 tests pass.")] },
      ask("sd-3", "Thanks, that is all."),
      { id: "sd-3r", role: "assistant", parts: [say("Done.")] },
    ];
    ids.set(made);
  });
});
const shown = signal(0);
/** A narrow pane (a phone, a split), as the window of the screenshots cannot be resized: the thread reads its own width. */
const narrow = signal(false);

function Sheet(props: { session: string }) {
  const chat = () => host.chat(props.session);
  const turns = () => turnsOf(chat().messages);
  const busy = () => chat().status === "streaming";
  const scope = { host, session: props.session };
  return (
    <ToolScope.Provider value={scope}>
      <Scroll testID="gallery" class="flex-1" contentClass="gap-8 pt-6 pb-16">
        <Each of={turns()} key={(turn) => turn.key}>
          {(turn, index) => {
            const last = () => index() === turns().length - 1;
            return (
              <ToolScope.Provider value={{ ...scope, rowMessages: () => turn().messages }}>
                <View class="w-full max-w-(--thread-width) gap-6 self-center px-4">
                  <If when={turn().messages[0]?.role === "user" ? turn().messages[0] : undefined}>{(prompt) => <Prompt message={prompt()} />}</If>
                  <TurnReply turn={turn()} live={busy() && last()} waiting={false} seconds={last() ? 72 : 0} onHide={() => {}} onApprove={async () => {}} />
                  <PendingSteers messages={turn().messages} live={busy() && last()} onInterrupt={async () => {}} />
                </View>
              </ToolScope.Provider>
            );
          }}
        </Each>
      </Scroll>
    </ToolScope.Provider>
  );
}

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row gap-1 px-2 py-1">
      <Each of={names} key={(name) => name}>
        {(name, index) => <Button label={name()} variant={shown() === index() ? "secondary" : "ghost"} onPress={() => shown.set(index())} />}
      </Each>
      <Button label={narrow() ? "Wide" : "Narrow"} variant="ghost" onPress={() => narrow.set(!narrow())} />
      {/* What a row last opened in the panels (the gallery has none to show it in). */}
      {/* The session a sender's button opened (the gallery has no window to show it in). */}
      <Text accessibilityLabel="Session opened" class="self-center text-xs text-muted-foreground">{opened() ? `Opened: ${desk.sessions().find((each) => each.id === opened()?.id)?.title ?? ""}` : ""}</Text>
      <Text accessibilityLabel="Opened" class="self-center text-xs text-muted-foreground">{requested()?.key ?? ""}</Text>
    </View>
    <View class={narrow() ? "w-96 flex-1 border-r-(length:--hairline) border-border" : "flex-1"}>
      <Each of={ids()} key={(id) => id}>
        {(id, index) => <If when={shown() === index()}><Sheet session={id()} /></If>}
      </Each>
    </View>
  </View>
));
