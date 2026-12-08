// The composer's model picker (Mod+Shift+M), on `ChoiceSurface`: with a pointer or keyboard, or room, the T3 Code-style
// `ModelBrowser` in a popover sized to the window (flipping above or below, its list scrolling in a short one); for a
// finger in a compact room, `ModelSections` in the sheet. An active turn keeps its harness.
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { Slider } from "nsh/base";
import { agents, type Agent } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import { efforts, type Effort, type NativeChoice } from "../harness/settings";
import { hardwareKeyboard } from "../lib/input";
import { appKey } from "../lib/keys";
import { MenuTrigger } from "../ui/menu";
import { ChoiceSurface, PickerBody, popoverHeight } from "../ui/picker";
import { control, iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { focusRing } from "../ui/states";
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

function ModelEffort<Id extends string>(props: { name: string; value: Id; stops: readonly { id: Id; label: string }[]; onChange: (value: Id) => void }) {
  const drag = signal<number>();
  effect(() => { props.value; props.stops; drag.set(undefined); });
  const index = () => drag() ?? Math.max(0, props.stops.findIndex(({ id }) => id === props.value));
  const label = () => props.stops[index()]?.label;
  const choose = (at: number) => {
    const stop = props.stops[at];
    if (!stop) return;
    drag.set(at);
    if (stop.id !== props.value) props.onChange(stop.id);
  };
  return (
    <View class="shrink-0 items-center border-t-(length:--hairline) border-line px-4 pb-1 pt-3">
      <View class="w-full max-w-64">
        <View class="flex-row flex-wrap items-center justify-between gap-x-2">
          <Text class="text-sm font-medium text-foreground">{props.name}</Text>
          <Text class="text-sm text-muted-foreground">{label()}</Text>
        </View>
        <View class="relative">
          <View class="pointer-events-none absolute inset-0 justify-center">
            <View class="h-8 rounded-full bg-input" />
          </View>
          <Slider
            testID="model-effort"
            accessibilityLabel={`${props.name}: ${label()}`}
            min={0}
            max={props.stops.length - 1}
            step={1}
            value={index()}
            onChange={({ value }) => typeof value === "number" && drag.set(value)}
            onChangeEnd={({ value }) => typeof value === "number" && choose(value)}
            trackClass="h-(--target) min-h-10 justify-center px-4"
            indicatorClass="h-8"
            thumbClass={`size-6 rounded-full bg-white shadow-sm data-dragging:shadow-md ${focusRing}`}
          />
        </View>
      </View>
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
  const effort = () => (
    <If when={props.nativeEffort} else={
      <If when={stops()}>{(choices) => <ModelEffort<Effort> name="Reasoning effort" value={props.effort!.value} stops={choices()} onChange={props.effort!.onChange} />}</If>
    }>
      {(native) => <ModelEffort name={native().option.label} value={native().option.value} stops={native().option.choices} onChange={native().onChange} />}
    </If>
  );
  const height = () => popoverHeight(props.nativeEffort || levels() ? 400 : 320);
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
          onClose={() => { if (hardwareKeyboard()) props.onClose?.(); }}
          accessibilityLabel="Models"
          placement={props.placement}
          popoverClass="w-120"
          popoverHeight={height()}
          trigger={(press) => (
            <MenuTrigger
              onPress={press}
              icon={harnessIcon(props.agent)}
              iconClass="text-foreground"
              label={chosen()?.label ?? props.model ?? "Model"}
              accessibilityLabel="Model"
              tooltip={<Tip label={`Model: ${chosen()?.label ?? agents[props.agent].label}`} shortcut="mod+shift+m" />}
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
            <View class="shrink">
              <PickerBody title="Select model">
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
