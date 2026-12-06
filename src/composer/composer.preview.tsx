// A test-only app: the composer alone, over no host, in a wide and a narrow
// card. Busy, its Stop is heard ("Stop asked") but the turn ends only when
// "End turn" is pressed, as an agent's does a moment after it is stopped. A
// third card, idle, lists made-up commands and files after `/` and `@`, and
// says what each send asked for and with what text, as Claude Code gets it
// and as the Codex adapter writes it. An app chord (Mod+K) counts its
// presses, and a note editor of its own keeps its keys while it has the focus.
// Last, a narrow draft's composer whose agent lists no commands and whose
// workspace can't be searched.
import { mount, signal, Text, View } from "nsh";
import { Button, createRichEditor, RichEditor } from "nsh/base";
import { appKey } from "../ui/app-keys";
import { agentIds, permissionModesOf } from "../host";
import { catalogOf, type ModelCatalog } from "./model-picker";
import { Composer } from "./composer";
import type { ComposerSuggestions } from "./completions";
import type { SendIntent } from "./send-controls";
import { codexMentions } from "../harness/mentions";
import { fuzzyMatch } from "./mentions";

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
  "claude-code": catalogOf([{ id: "opus", label: "Opus 4.7", isDefault: true }, { id: "sonnet", label: "Sonnet 5.5" }]),
  codex: catalogOf([{ id: "gpt", label: "GPT-6.1" }]),
};

function Card(props: { name: string; width: number }) {
  const draft = signal("");
  const busy = signal(true);
  const stops = signal(0);
  const intent = signal("none");
  const mode = signal(permissionModesOf(agentIds[0]).find((each) => each.isDefault)?.id ?? "default");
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

/** An agent with no commands, over a workspace that can't be searched: the list says so. */
const troubled: ComposerSuggestions = {
  agent: "Codex",
  commands: async () => [],
  files: async () => {
    throw new Error("The home folder and the file system's root are too large to search.");
  },
};

/** A draft's composer (not docked), narrow: its list is part of the card, under the text. */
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
  const send = (intent: SendIntent) => {
    sent.set(`${intent} | claude: ${draft()} | codex: ${codexMentions(draft())}`);
    draft.set("");
  };
  return (
    <View class="gap-2" style={{ width: 640 }} accessibilityLabel="Mentions">
      <Composer
        draft={draft()}
        onDraft={draft.set}
        onSend={send}
        busy={false}
        history={["first prompt", "second prompt"]}
        model={{ catalog, agent: "claude-code", model: undefined, onChange: () => {} }}
        docked
        suggestions={suggestions}
      />
      <Text class="text-sm text-muted-foreground">{`Draft: ${draft()}`}</Text>
      <Text class="text-sm text-muted-foreground">{`Sent: ${sent()}`}</Text>
    </View>
  );
}

const chords = signal(0);
appKey("mod+k", () => chords.update((count) => count + 1));
const notes = createRichEditor({});

mount(() => (
  <View class="flex-1 gap-6 bg-background p-4">
    <Mentions />
    <Text class="text-sm text-muted-foreground">{`Mod+K pressed ${chords()}`}</Text>
    <RichEditor editor={notes} accessibilityLabel="Notes" class="h-10 text-foreground" />
    <Card name="Wide" width={640} />
    <Card name="Narrow" width={360} />
    <Troubled />
  </View>
));
