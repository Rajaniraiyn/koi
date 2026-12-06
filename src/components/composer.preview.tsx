// A test-only app: the composer alone, over no host, in a wide and a narrow
// card. Busy, its Stop is heard ("Stop asked") but the turn ends only when
// "End turn" is pressed, as an agent's does a moment after it is stopped.
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { agentIds, permissionModesOf } from "../host";
import { catalogOf, type ModelCatalog } from "./model-picker";
import { Composer } from "./composer";

const catalog: ModelCatalog = {
  "claude-code": catalogOf([{ id: "opus", label: "Opus 4.7", isDefault: true }, { id: "sonnet", label: "Sonnet 5.5" }]),
  codex: catalogOf([{ id: "gpt", label: "GPT-6.1" }]),
};

function Card(props: { name: string; width: number }) {
  const draft = signal("");
  const busy = signal(true);
  const stops = signal(0);
  const mode = signal(permissionModesOf(agentIds[0]).find((each) => each.isDefault)?.id ?? "default");
  return (
    <View class="gap-2" style={{ width: props.width }} accessibilityLabel={props.name}>
      <Composer
        draft={draft()}
        onDraft={draft.set}
        onSend={() => draft.set("")}
        onStop={() => stops.update((count) => count + 1)}
        busy={busy()}
        model={{ catalog, agent: "claude-code", model: undefined, onChange: () => {} }}
        permission={{ modes: permissionModesOf("claude-code"), value: mode(), onChange: mode.set }}
        docked
      />
      <Text class="text-sm text-muted-foreground">{`${props.name}: ${stops()} stop asked`}</Text>
      <Button accessibilityLabel={`End turn ${props.name}`} onPress={() => busy.set(false)}>
        <Text class="text-sm text-foreground">End turn</Text>
      </Button>
    </View>
  );
}

mount(() => (
  <View class="flex-1 gap-6 bg-background p-4">
    <Card name="Wide" width={640} />
    <Card name="Narrow" width={360} />
  </View>
));
