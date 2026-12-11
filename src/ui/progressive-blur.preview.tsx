// A test app: `ProgressiveBlur` in each of its uses over the same lines. A still band at the foot (the docked composer's),
// opaque in the page's color at the bottom edge; a blur swept in from the leading edge (the drawer's page) and one from
// the trailing edge (under the panels page), each bound to one animated value that "Sweep" springs between 0 and 1 and
// the steps set; and an even blur faded by the same value (the drawer's content coming into focus).
import "../app/theme";
import { createAnimatedValue, mount, Scroll, Text, View } from "nsh";
import { Button } from "./button";
import { structural } from "./motion";
import { ProgressiveBlur, type BlurEdge } from "./progressive-blur";

const lines = Array.from({ length: 40 }, (_, at) => `${at + 1}. The agent reads src/file${at}.ts and keeps every word it was given, in order.`);
const progress = createAnimatedValue(0);
let to = 0;

function Lines() {
  return (
    <Scroll class="flex-1">
      <View class="gap-1 p-3">
        <Each of={lines}>
          {(line, at) => <Text class={at() % 7 === 3 ? "rounded-(--radius-control) bg-primary px-2 py-1 text-xs text-primary-foreground" : "text-xs text-foreground"}>{line()}</Text>}
        </Each>
      </View>
    </Scroll>
  );
}

function Swept(props: { edge?: BlurEdge; label: string }) {
  return (
    <View class="flex-1 overflow-hidden rounded-(--radius) border-(length:--hairline) border-border">
      <Lines />
      <ProgressiveBlur testID={`blur ${props.label}`} edge={props.edge} progress={progress} tint={props.edge ? { alpha: 0.72, from: 0 } : false} class="absolute inset-0" />
      <Text class="absolute top-2 left-2 rounded-(--radius-control) bg-card px-2 py-1 text-xs font-medium text-card-foreground">{props.label}</Text>
    </View>
  );
}

mount(() => (
  <View class="flex-1 gap-3 bg-background p-4">
    <View class="flex-row gap-2">
      <Button
        label="Sweep"
        onPress={() => {
          to = to ? 0 : 1;
          void progress.spring(to, structural);
        }}
      />
      <Each of={[0, 0.25, 0.5, 0.75, 1]}>
        {(step) => (
          <Button
            label={`${step() * 100}%`}
            onPress={() => {
              to = step();
              progress.set(step());
            }}
          />
        )}
      </Each>
    </View>
    <View class="flex-1 flex-row gap-3">
      <Swept edge="leading" label="From the leading edge" />
      <Swept edge="trailing" label="From the trailing edge" />
      <Swept label="Even" />
    </View>
    <View class="h-72 overflow-hidden rounded-(--radius) border-(length:--hairline) border-border">
      <Lines />
      <View class="absolute inset-x-0 bottom-0 h-28 px-4 pb-4" style={{ pointerEvents: "box-none" }}>
        <ProgressiveBlur testID="blur band" edge="bottom" class="absolute inset-x-0 bottom-0 -top-6" />
        <View class="flex-1 rounded-(--radius-pane) border-(length:--hairline) border-border bg-card/80 px-4 pt-3.5">
          <Text class="text-base text-muted-foreground">Ask anything</Text>
        </View>
      </View>
    </View>
  </View>
));
