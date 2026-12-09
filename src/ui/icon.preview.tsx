// Test app: every semantic icon (`ui/icon.ts`) at the inline and control sizes beside a label at body size, so their
// sizes and weights can be judged against text, then the SF Symbol Apple's frameworks draw for it.
import { mount, Scroll, Text, View } from "nsh";
import "../app/theme";
import { Icon } from "./glyph";
import * as icon from "./icon";
import { drawingsOf } from "./icon-sets/draw";
import { iconSize } from "./scale";
import { type } from "./type";

const rows = Object.entries(icon).flatMap(([name, drawing]) => {
  const drawings = drawingsOf(drawing);
  return drawings ? [{ name, drawing, sf: drawings.sf }] : [];
});

mount(() => (
  <Scroll class="flex-1 bg-background">
    <View class="gap-1 p-6">
      <Text class={`pb-2 ${type.meta}`}>{`${rows.length} icons`}</Text>
      <Each of={rows} key={(row) => row.name}>
        {(row) => (
          <View testID={row().name} class="flex-row items-center gap-3">
            <Text class={`w-36 ${type.body} text-foreground`}>{row().name}</Text>
            <View class="w-32 flex-row items-center gap-1.5 text-foreground">
              <Icon icon={row().drawing} size={iconSize.inline} />
              <Icon icon={row().drawing} size={iconSize.control} />
              <Text class={type.body}>Aa</Text>
            </View>
            <Text class={`${type.meta} text-muted-foreground`}>{row().sf ?? "—"}</Text>
          </View>
        )}
      </Each>
    </View>
  </Scroll>
));
