// Test-only app: the composer over no host in a wide and a narrow card that take files (Stop is counted, "End turn" ends the turn), an idle card with made-up commands and files, and a draft whose agent lists nothing.
import "../app/theme";
import { host, mount, signal, Text, View } from "nsh";
import { Button, createRichEditor, RichEditor } from "nsh/base";
import { onAction } from "../lib/keys";
import { agentIds, permissionModesOf } from "../host";
import { permissionModesIn } from "../harness/access";
import type { NativeOption } from "../harness/settings";
import { eachAgent } from "../host/agents";
import { Composer, placeholders } from "./composer";
import type { ComposerSuggestions } from "./completions";
import type { Attachment } from "./files";
import type { SendIntent } from "./send-controls";
import { codexMentions } from "../harness/mentions";
import { fuzzyMatch } from "./mentions";
import { catalogOf, type ModelCatalog } from "./models";
import type { Effort } from "../harness/settings";

const files = ["src/main.ts", "src/components/composer.tsx", "docs/read me.md", "README.md", ...Array.from({ length: 12 }, (_, at) => `notes/note-${at + 1}.md`)];
const suggestions: ComposerSuggestions = {
  agent: "Claude Code",
  commands: async () => [
    { name: "review", description: "Review the changes", argumentHint: "[focus]", kind: "command" },
    { name: "compact", description: "Compact the conversation", kind: "builtin" },
    { name: "pdf", description: "Read and write PDFs", kind: "skill" },
    { name: "code-reviewer", description: "Reviews code", kind: "agent" },
  ],
  files: async (query) =>
    files.flatMap((path) => {
      const match = fuzzyMatch(query, path);
      return match ? [{ path, score: match.score, indices: match.indices }] : [];
    }),
};

const catalog: ModelCatalog = {
  ...eachAgent(() => []),
  "claude-code": catalogOf([{ id: "opus", label: "Opus 4.7", isDefault: true, effortLevels: ["low", "medium", "high"] }, { id: "sonnet", label: "Sonnet 5.5" }]),
  codex: catalogOf([{ id: "gpt", label: "GPT-6.1" }]),
  opencode: catalogOf([{ id: "runtime/one", label: "Example One", group: "Runtime Models", isDefault: true }]),
};

/** Each placeholder set as the field sets it, in the room a phone's pill leaves it (390 wide: attach, mic and Send take the rest). */
const Hints = () => (
  <View class="pointer-events-none absolute" style={{ width: 170, opacity: 0 }}>
    {Object.values(placeholders).map((text) => (
      <Text accessibilityLabel={`Hint ${text}`} class="text-base">{text}</Text>
    ))}
  </View>
);

function Card(props: { name: string; width: number }) {
  const draft = signal("");
  const busy = signal(true);
  const stops = signal(0);
  const intent = signal("none");
  const mode = signal(permissionModesOf(agentIds[0]).find((each) => each.isDefault)?.id ?? "default");
  const files = signal<Attachment[]>([]);
  return (
    <View class="gap-2" style={{ width: props.width }} accessibilityLabel={props.name}>
      <Composer
        draft={draft()}
        onDraft={draft.set}
        onSend={(asked) => (intent.set(asked), draft.set(""))}
        onStop={() => stops.update((count) => count + 1)}
        busy={busy()}
        model={{ catalog, agent: "claude-code", model: undefined, onChange: () => {} }}
        permission={{ modes: permissionModesOf("claude-code"), value: mode(), onChange: mode.set }}
        attachments={{ files: files(), onChange: files.set }}
        docked
      />
      <Text class="text-sm text-muted-foreground">{`${props.name}: ${stops()} stop asked`}</Text>
      <Text class="text-sm text-muted-foreground">{`${props.name} sent: ${intent()}`}</Text>
      <Button accessibilityLabel={`End turn ${props.name}`} onPress={() => busy.set(false)}>
        <Text class="text-sm text-foreground">End turn</Text>
      </Button>
    </View>
  );
}

const troubled: ComposerSuggestions = {
  agent: "Codex",
  commands: async () => [],
  files: async () => {
    throw new Error("The home folder and the file system's root are too large to search.");
  },
};

function Troubled() {
  const draft = signal("");
  return (
    <View style={{ width: 360 }} accessibilityLabel="Troubled">
      <Composer
        draft={draft()}
        onDraft={draft.set}
        onSend={() => {}}
        busy={false}
        model={{ catalog, agent: "codex", model: undefined, onChange: () => {} }}
        docked={false}
        suggestions={troubled}
      />
    </View>
  );
}

function Mentions() {
  const draft = signal("");
  const sent = signal("");
  const effort = signal<Effort>("provider-default");
  const includeLogs = signal(false);
  const send = (intent: SendIntent) => {
    sent.set(`${intent} | claude: ${draft()} | codex: ${codexMentions(draft())}`);
    draft.set("");
  };
  return (
    <View class="max-w-full gap-2" style={{ width: 640 }} accessibilityLabel="Mentions">
      <Composer
        draft={draft()}
        onDraft={draft.set}
        onSend={send}
        busy={false}
        history={["first prompt", "second prompt"]}
        model={{ catalog, agent: "claude-code", model: undefined, onChange: () => {} }}
        effort={{ value: effort(), onChange: effort.set }}
        nativeOptions={[{ id: "logs", label: "Include logs", kind: "switch", value: includeLogs() }]}
        onNativeOption={(id, value) => { if (id === "logs" && typeof value === "boolean") includeLogs.set(value); }}
        docked
        suggestions={suggestions}
      />
      <Text class="text-sm text-muted-foreground">{`Draft: ${draft()}`}</Text>
      <Text class="text-sm text-muted-foreground">{`Sent: ${sent()}`}</Text>
    </View>
  );
}

function AdvertisedControls() {
  const mode = signal("build");
  const depth = signal("runtime-default");
  const options = (): NativeOption[] => [
    { id: "work-mode", label: "Mode", category: "mode", kind: "choice", value: mode(), choices: [{ id: "build", label: "Build" }, { id: "plan", label: "Plan", detail: "Read-only agent for planning." }] },
    { id: "depth", label: "Thinking", category: "thought_level", kind: "choice", value: depth(), choices: [{ id: "runtime-default", label: "Default" }, { id: "runtime-extra", label: "Extended" }] },
  ];
  return (
    <Composer
      draft="A prompt"
      onDraft={() => {}}
      onSend={() => {}}
      busy={false}
      docked
      model={{ catalog, agent: "opencode", model: "runtime/one", onChange: () => {} }}
      nativeOptions={options()}
      // `nativePermission`: the agent's own modes are the permission picker, as for an ACP session.
      permission={host.params.nativePermission ? { modes: permissionModesIn({ permissionModes: [], nativeModes: true }, options()), native: true, value: mode(), onChange: mode.set } : undefined}
      onNativeOption={(id, value) => {
        if (typeof value === "string") (id === "work-mode" ? mode : depth).set(value);
      }}
    />
  );
}

const chords = signal(0);
onAction("koi::Palette", () => chords.update((count) => count + 1));
const notes = createRichEditor({});

mount(() => (
  host.params.advertisedControls ? <View class="flex-1 justify-end bg-background p-4"><AdvertisedControls /></View> :
  <View class="flex-1 gap-6 bg-background p-4">
    <Mentions />
    <Text class="text-sm text-muted-foreground">{`Mod+K pressed ${chords()}`}</Text>
    <RichEditor editor={notes} accessibilityLabel="Notes" class="h-10 text-foreground" />
    <Card name="Wide" width={640} />
    <Card name="Narrow" width={360} />
    <Hints />
    <Troubled />
  </View>
));
