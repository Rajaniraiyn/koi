import { Text, token, View } from "nsh";
import { DiffView } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Bubble, Words } from "../conversation/message";
import { TurnReply } from "../conversation/turn";
import type { Turn } from "../conversation/turns";
import { conversationBackground, display, look } from "../theme/preferences";
import { ago } from "../ui/time";
import { row } from "../ui/scale";

function Preview(props: { label: string; children: JSX.Element; background?: string }) {
  return (
    <View class="px-(--space-inset) pt-3 pb-2">
      <View
        accessibilityLabel={props.label}
        class="overflow-hidden gap-2 rounded-(--radius-pane) border-(length:--hairline) border-line bg-card px-3 py-2.5"
        style={{ backgroundImage: props.background }}
      >
        {props.children}
      </View>
    </View>
  );
}

export function TextPreview() {
  return (
    <Preview label="Text preview">
      <Bubble text="Why does the config test fail in CI?" />
      <Words words={{ text: 'Resolve the path from the test’s own file.\n\n```ts\nconst path = new URL("./config.json", import.meta.url);\n```', streaming: false }} />
    </Preview>
  );
}

export function LayoutPreview(props: { pane: boolean }) {
  const inset = () => props.pane && look().pane === "inset";
  return (
    <Preview label="Layout preview">
      <View class="flex-row overflow-hidden rounded-(--radius-pane) bg-sidebar">
        <If when={props.pane}>
          <View class="w-1/4 gap-1.5 px-2 py-3">
            <View class="h-1.5 w-3/4 rounded-full bg-faint" />
            <View class="h-1.5 w-1/2 rounded-full bg-line" />
          </View>
        </If>
        <View class={`min-w-0 flex-1 items-center bg-background px-3 py-2 ${inset() ? "m-2 rounded-(--radius-pane)" : ""}`}>
          <View testID="layout-preview-row" class={`${row} items-center justify-center rounded-(--radius-control) border-(length:--hairline) border-line bg-card px-2 ${props.pane && look().width === "default" ? "w-3/4" : "w-full"}`}>
            <Text class="text-sm text-foreground">Ask anything</Text>
          </View>
        </View>
      </View>
    </Preview>
  );
}

const sampleTurn: Turn = {
  key: "appearance-preview",
  messages: [{
    id: "appearance-preview-reply",
    role: "assistant",
    parts: [
      { type: "text", text: "I’ll check where the test looks for its configuration." },
      { type: "reasoning", text: "CI runs the test from another folder.", state: "done" },
      { type: "tool-read", toolCallId: "appearance-preview-read", state: "output-available", input: { file_path: "config.test.ts" }, output: { type: "text", file: { filePath: "config.test.ts", content: "read('./config.json')", numLines: 1, startLine: 1, totalLines: 1 } } },
      { type: "tool-bash", toolCallId: "appearance-preview-test", state: "output-available", input: { command: "bun test config" }, output: { stdout: "1 pass", stderr: "", interrupted: false } },
      { type: "text", text: "The test now finds its configuration from any folder." },
    ],
  }],
};

export function ConversationPreview() {
  return (
    <Preview label="Conversation preview" background={conversationBackground()}>
      <Bubble text="Can you check the config test?" />
      <TurnReply turn={sampleTurn} live={false} waiting={false} seconds={0} onHide={() => {}} onApprove={() => {}} />
    </Preview>
  );
}

export function DiffPreview() {
  return (
    <Preview label="Diff preview">
      <DiffView
        accessibilityLabel="Sample file change"
        oldValue={'const config = read("./config.json");'}
        newValue={'const config = read(new URL("./config.json", import.meta.url));'}
        language="config.test.ts"
        layout={display().diffLayout}
        softWrap={display().diffLayout === "unified" && display().wrapLines}
        fontSize={token("text-code")}
        class="h-24 rounded-(--radius) border-(length:--hairline) border-line bg-background"
      />
    </Preview>
  );
}

export function SidebarPreview() {
  const updated = Date.now() - 5 * 60_000;
  return (
    <Preview label="Sidebar preview">
      <View class="flex-row items-center gap-2 rounded-(--radius-control) bg-sidebar px-2 py-1.5">
        <Text class="min-w-0 flex-1 text-sm text-foreground">Fix the config test</Text>
        <If when={ago(updated)}>{(time) => <Text testID="session-preview-time" class="text-xs text-faint tabular-nums">{time()}</Text>}</If>
      </View>
    </Preview>
  );
}
