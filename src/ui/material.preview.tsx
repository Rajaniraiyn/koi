// A test-only app: a transcript scrolling under a docked bar of each material, behind a progressive blur, beside a
// card, a popover, a tooltip and a sheet over the same lines.
import "../app/theme";
import { mount, Scroll, Text, View } from "nsh";
import { Surface, type MaterialKind } from "./material";
import { ProgressiveBlur } from "./progressive-blur";

const lines = Array.from({ length: 60 }, (_, at) => `${at + 1}. The agent reads src/file${at}.ts and keeps every word it was given, in order.`);
const kinds: MaterialKind[] = ["card", "popover", "tip", "sheet"];

mount(() => (
  <View class="flex-1 bg-background">
    <Scroll class="flex-1">
      <View class="gap-1 p-4 pb-40">
        <Each of={lines}>
          {(line, at) => <Text class={at() % 7 === 3 ? "rounded-(--radius-control) bg-primary px-2 py-1 text-sm text-primary-foreground" : "text-sm text-foreground"}>{line()}</Text>}
        </Each>
      </View>
    </Scroll>
    <View class="absolute top-16 left-40 gap-3">
      <Each of={kinds}>
        {(kind) => (
          <Surface kind={kind()} accessibilityLabel={`${kind()} material`} class="w-56 rounded-(--radius) px-3 py-2">
            <Text class="text-sm font-medium text-popover-foreground">{kind()}</Text>
            <Text class="text-xs text-muted-foreground">Secondary text on it</Text>
          </Surface>
        )}
      </Each>
    </View>
    <View class="absolute inset-x-0 bottom-0 px-4 pb-4" style={{ pointerEvents: "box-none" }}>
      <ProgressiveBlur edge="bottom" class="absolute inset-0" />
      <Surface kind="bar" accessibilityLabel="bar material" class="h-28 rounded-(--radius-pane) px-4 pt-3.5">
        <Text class="text-base text-muted-foreground">Ask anything</Text>
      </Surface>
    </View>
  </View>
));
