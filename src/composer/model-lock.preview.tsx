// Test-only app: the model picker while a turn runs in Claude Code, so the other harnesses are locked.
import "../app/theme";
import { mount, signal, View } from "nsh";
import { eachAgent } from "../host/agents";
import { ModelPicker } from "./model-picker";
import { catalogOf, type ModelCatalog } from "./models";

const catalog: ModelCatalog = {
  ...eachAgent(() => []),
  "claude-code": catalogOf([{ id: "opus", label: "Opus 4.7", isDefault: true }, { id: "sonnet", label: "Sonnet 5.5" }]),
  codex: catalogOf([{ id: "gpt", label: "GPT-6.1" }]),
};

mount(() => {
  const model = signal<string>();
  return (
    <View class="flex-1 justify-end bg-background p-4">
      <ModelPicker catalog={catalog} agent="claude-code" model={model()} lockedAgent="claude-code" onChange={(_, id) => model.set(id)} />
    </View>
  );
});
