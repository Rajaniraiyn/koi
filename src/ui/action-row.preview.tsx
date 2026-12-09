// Test-only app: one notice with its actions in three boxes of a wide window: a wide one, a phone's width, and a narrow
// column beside a wide one (a split pane), which stacks by its own room, not the window's.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { ActionRow } from "./action-row";
import { Button } from "./button";

const pressed = signal("none");
const words = "The prompt cache expired 9 hours ago, and this conversation holds 226k tokens. Compact before continuing?";

function Notice(props: { name: string; width: number }) {
  return (
    <View style={{ width: props.width }} class="rounded-(--radius) border-(length:--hairline) border-border bg-card">
      <ActionRow
        accessibilityLabel={`${props.name} notice`}
        class="py-1.5 pr-1.5 pl-3"
        actions={
          <>
            <Button label="Compact" size="small" variant="secondary" onPress={() => pressed.set(`${props.name} compact`)} />
            <Button label="Not now" size="small" variant="ghost" onPress={() => pressed.set(`${props.name} not now`)} />
          </>
        }
      >
        <Text class="text-sm text-muted-foreground">{words}</Text>
      </ActionRow>
    </View>
  );
}

mount(() => (
  <View class="flex-1 gap-4 bg-background p-4">
    <Text class="text-sm text-muted-foreground">{`pressed: ${pressed()}`}</Text>
    <Notice name="Wide" width={700} />
    <View class="flex-row flex-wrap items-start gap-4">
      <Notice name="Phone" width={358} />
      <Notice name="Split" width={480} />
    </View>
  </View>
));
