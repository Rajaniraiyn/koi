// The composer's model picker (Mod+Shift+M), on `ChoiceSurface`: with a pointer or keyboard, or room, the T3 Code-style
// `ModelBrowser` in a popover sized to the window (flipping above or below, its list scrolling in a short one); for a
// finger in a compact room, `ModelSections` in the sheet. An active turn keeps its harness.
import { signal, Text, View } from "nsh";
import { agentIcons, agents, type Agent } from "../host";
import { focusComposer } from "../lib/focus";
import { appKey } from "../lib/keys";
import { MenuTrigger } from "../ui/menu";
import { ChoiceSurface, PickerBody, popoverHeight } from "../ui/picker";
import { control, iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { ModelBrowser, ModelSections } from "./model-list";
import { type AgentIssues, defaultModelOf, type ModelCatalog, type LoadModels } from "./models";
import { Tip } from "../ui/button";

/** The chip's least width, its placeholder's too: a model's usual name, so loading moves nothing. */
const chipWidth = "min-w-28";

export type ModelPickerProps = {
  /** `undefined` while loading. */
  catalog?: ModelCatalog;
  agent: Agent;
  /** None: the agent's default (`defaultModelOf`). */
  model?: string;
  lockedAgent?: Agent;
  onChange: (agent: Agent, model: string) => void;
  placement?: "top" | "bottom";
  agentIssues?: AgentIssues;
  loadModels?: LoadModels;
  compact?: boolean;
};

export function ModelPicker(props: ModelPickerProps) {
  const open = signal(false);
  const chosenId = () => props.model ?? defaultModelOf(props.catalog?.[props.agent]);
  const chosen = () => props.catalog?.[props.agent]?.find((model) => model.id === chosenId());
  const change = (agent: Agent, model: string) => (open.set(false), props.onChange(agent, model));
  appKey("mod+shift+m", () => props.catalog && open.set(true), { when: "always" });
  return (
    <If
      when={!!props.catalog}
      else={
        // The chip's own shape, as wide as a chip at rest, so the toolbar holds still while the models load.
        <View accessibilityLabel="Loading models" class={`${control} ${chipWidth} flex-row items-center gap-1.5 px-2`}>
          <Spinner size={iconSize.inline} />
          <Text class="line-clamp-1 shrink text-sm text-muted-foreground">Models</Text>
        </View>
      }
    >
      {() => (
        <ChoiceSurface
          open={open()}
          onOpenChange={open.set}
          onClose={focusComposer}
          accessibilityLabel="Models"
          placement={props.placement}
          popoverClass="w-120"
          popoverHeight={popoverHeight(320)}
          trigger={(press) => (
            <MenuTrigger
              onPress={press}
              icon={agentIcons[props.agent]}
              iconClass="text-foreground"
              label={chosen()?.label ?? props.model ?? "Model"}
              accessibilityLabel="Model"
              tooltip={<Tip label={`Model: ${chosen()?.label ?? agents[props.agent].label}`} shortcut="mod+shift+m" />}
              class={props.compact ? "max-w-44" : chipWidth}
              chevron
            />
          )}
          popover={() => (
            <View style={{ height: popoverHeight(320) }} class="max-h-full flex-row">
              <ModelBrowser catalog={props.catalog ?? {}} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} agentIssues={props.agentIssues} loadModels={props.loadModels} onChange={change} onClose={() => open.set(false)} />
            </View>
          )}
          sheet={() => (
            <PickerBody title="Select model">
              <ModelSections catalog={props.catalog ?? {}} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} agentIssues={props.agentIssues} loadModels={props.loadModels} onChange={change} />
            </PickerBody>
          )}
        />
      )}
    </If>
  );
}
