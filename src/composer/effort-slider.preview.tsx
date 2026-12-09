// Test-only app: the effort slider on a popover's surface, with every reasoning effort and with a short subset (a model
// offering three), each keeping its own choice. No host, no agents.
import "../app/theme";
import { mount, signal, View } from "nsh";
import { efforts, type Effort } from "../harness/settings";
import { inputListeners } from "../lib/input";
import { EffortSlider } from "./effort-slider";

const short = efforts.filter(({ id }) => id === "low" || id === "medium" || id === "high");

function Chosen(props: { name: string; stops: readonly { id: Effort; label: string }[]; first: Effort }) {
  const value = signal<Effort>(props.first);
  return (
    <View class="items-center rounded-xl border-(length:--hairline) border-line bg-popover px-4 pb-1 pt-3">
      <EffortSlider name={props.name} value={value()} stops={props.stops} onChange={value.set} />
    </View>
  );
}

mount(() => (
  <View {...inputListeners} class="flex-1 gap-10 bg-background p-8">
    <Chosen name="Reasoning effort" stops={efforts} first="medium" />
    <Chosen name="Effort" stops={short} first="low" />
  </View>
));
