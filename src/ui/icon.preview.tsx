// Test app: every semantic icon (`ui/icon.ts`) in every set beside a label at body size, so the sets' sizes and weights
// can be judged against text: Material Symbols (Android), Fluent (Windows), Lucide (macOS's and iOS's views, Linux,
// the web), then the SF Symbol Apple's frameworks draw for it; a meaning with a selected drawing shows it last in its
// set's column. The column this OS draws is marked.
import { mount, Scroll, Text, View } from "nsh";
import "../app/theme";
import { conventions } from "../lib/traits";
import { Icon } from "./glyph";
import * as icon from "./icon";
import { drawingsOf, type Drawings } from "./icon-sets/draw";
import { iconSize } from "./scale";
import { type } from "./type";

const sets = ["material", "fluent", "lucide"] as const;
const rows = Object.entries(icon).flatMap(([name, drawing]) => {
  const drawings = drawingsOf(drawing);
  return drawings ? [{ name, drawings }] : [];
});

const Drawing = (props: { drawings: Drawings; set: (typeof sets)[number] }) => (
  <View class={`w-32 flex-row items-center gap-1.5 ${conventions.icons === props.set ? "text-foreground" : "text-muted-foreground"}`}>
    <If when={props.drawings[props.set]} else={<Text class={`${type.meta} text-faint`}>(Lucide)</Text>}>
      {(drawing) => (
        <>
          <Icon icon={drawing()} size={iconSize.inline} />
          <Icon icon={drawing()} size={iconSize.control} />
          <If when={props.drawings.selected?.[props.set]}>{(selected) => <Icon icon={selected()} size={iconSize.control} />}</If>
          <Text class={type.body}>Aa</Text>
        </>
      )}
    </If>
  </View>
);

mount(() => (
  <Scroll class="flex-1 bg-background">
    <View class="gap-1 p-6">
      <View class="flex-row gap-3 pb-2">
        <Text class={`w-36 ${type.meta}`}>{`${rows.length} icons`}</Text>
        <Each of={sets}>{(set) => <Text class={`w-32 ${type.meta} ${conventions.icons === set() ? "font-semibold" : ""}`}>{set()}</Text>}</Each>
        <Text class={type.meta}>SF Symbol</Text>
      </View>
      <Each of={rows} key={(row) => row.name}>
        {(row) => (
          <View testID={row().name} class="flex-row items-center gap-3">
            <Text class={`w-36 ${type.body} text-foreground`}>{row().name}</Text>
            <Each of={sets}>{(set) => <Drawing drawings={row().drawings} set={set()} />}</Each>
            <Text class={`${type.meta} text-muted-foreground`}>{row().drawings.sf ?? "—"}</Text>
          </View>
        )}
      </Each>
    </View>
  </Scroll>
));
