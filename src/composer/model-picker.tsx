// The composer's model picker (Mod+Shift+M), on `ChoiceSurface`: with a pointer or keyboard, or room, the T3 Code-style
// `ModelBrowser` in a popover sized to the window (flipping above or below, its list scrolling in a short one); for a
// finger in a compact room, `ModelSections` in the sheet. An active turn keeps its harness.
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { agents, type Agent } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import { efforts, type Effort, type NativeChoice } from "../harness/settings";
import { hardwareKeyboard } from "../lib/input";
import { keyOf, onAction } from "../lib/keys";
import { MenuTrigger } from "../ui/menu";
import { ChoiceSurface, PickerBody } from "../ui/picker";
import { control, iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { EffortSlider, type EffortSliderProps } from "./effort-slider";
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
  effort?: { value: Effort; onChange: (effort: Effort) => void };
  nativeEffort?: { option: NativeChoice; onChange: (value: string) => void };
  onClose?: () => void;
};

/** The effort slider in the picker, below its list or its sections, across a hairline. */
function ModelEffort<Id extends string>(props: EffortSliderProps<Id>) {
  return (
    <View class="shrink-0 items-center border-t-(length:--hairline) border-line px-4 pb-1 pt-3">
      <EffortSlider name={props.name} value={props.value} stops={props.stops} onChange={props.onChange} />
    </View>
  );
}

export function ModelPicker(props: ModelPickerProps) {
  const open = signal(false);
  const browsing = signal<Agent>();
  effect(() => {
    if (open()) {
      browsing.set(undefined);
      untracked(() => props.loadModels?.([props.agent], true));
    }
  });
  const chosenId = computed(() => props.model ?? defaultModelOf(props.catalog?.[props.agent]));
  const chosen = computed(() => {
    const id = chosenId();
    return props.catalog?.[props.agent]?.find((model) => model.id === id);
  });
  const change = (agent: Agent, model: string) => (open.set(false), props.onChange(agent, model));
  const levels = computed(() => {
    const model = chosen();
    if (!props.effort || (!props.model && !model?.isDefault)) return;
    return model?.effortLevels?.some((level) => level !== "provider-default") ? model.effortLevels : undefined;
  });
  const stops = computed(() => {
    const available = levels();
    return available && efforts.filter(({ id }) => id === "provider-default" || available.includes(id));
  });
  const reasoning = computed(() => {
    const choices = stops();
    return choices && props.effort && { ...props.effort, stops: choices };
  });
  const effort = () => (
    <If when={props.nativeEffort} else={
      <If when={reasoning()}>{(chosen) => <ModelEffort<Effort> name="Reasoning effort" value={chosen().value} stops={chosen().stops} onChange={chosen().onChange} />}</If>
    }>
      {(native) => <ModelEffort name={native().option.label} value={native().option.value} stops={native().option.choices} onChange={native().onChange} />}
    </If>
  );
  const height = () => (props.nativeEffort || levels() ? 400 : 320);
  onAction("koi::ChooseModel", () => props.catalog && open.set(true));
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
          onClose={() => { if (hardwareKeyboard()) props.onClose?.(); }}
          accessibilityLabel="Models"
          placement={props.placement}
          popoverClass="w-120"
          popoverHeight={height()}
          sheetHeight={{ fraction: 0.72 }}
          trigger={(press) => (
            <MenuTrigger
              onPress={press}
              icon={harnessIcon(props.agent)}
              iconClass="text-foreground"
              label={chosen()?.label ?? props.model ?? "Model"}
              accessibilityLabel="Model"
              tooltip={<Tip label={`Model: ${chosen()?.label ?? agents[props.agent].label}`} shortcut={keyOf("koi::ChooseModel")} />}
              class={props.compact ? "max-w-44" : chipWidth}
              chevron
            />
          )}
          popover={() => (
            <View style={{ height: height() }} class="max-h-full">
              <ModelBrowser catalog={props.catalog ?? {}} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} agentIssues={props.agentIssues} loadModels={props.loadModels} modelControls={effort()} onChange={change} onClose={() => open.set(false)} />
            </View>
          )}
          sheet={() => (
            <View class="min-h-0 flex-1">
              <PickerBody title="Select model" fill>
                <ModelSections catalog={props.catalog ?? {}} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} agentIssues={props.agentIssues} loadModels={props.loadModels} onBrowse={browsing.set} onChange={change} />
              </PickerBody>
              <If when={!browsing() || browsing() === props.agent}>{effort}</If>
            </View>
          )}
        />
      )}
    </If>
  );
}
