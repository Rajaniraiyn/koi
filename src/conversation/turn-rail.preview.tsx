// Two turn rails over stand-in conversations: a few turns in a tall pane, and many in a short one.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { type RailTurn, TurnRail } from "./turn-rail";

const prompts = ["Fix the failing build on main", "Why does the sidebar flicker when it opens?\nIt only happens on Linux.", "Add a test for the composer's history", "Rename koi-host to host everywhere"];
const few = prompts.map((text, index) => ({ key: `few ${index}`, text: () => text }));
const many = Array.from({ length: 60 }, (_, index) => ({ key: `many ${index}`, text: () => `Prompt ${index + 1}: ${prompts[index % prompts.length]}` }));

function Pane(props: { name: string; turns: RailTurn[]; class: string }) {
  const current = signal(props.turns.length - 1);
  return (
    <View class={`flex-row rounded-(--radius-pane) border-(length:--hairline) border-border bg-card ${props.class}`}>
      <TurnRail turns={props.turns} current={current()} onJump={current.set} />
      <View class="flex-1 justify-center p-3">
        <Text class="text-sm text-foreground">{`${props.name}: turn ${current() + 1} of ${props.turns.length}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <View class="flex-1 flex-row gap-4 bg-background p-4">
    <Pane name="Few" turns={few} class="h-96 flex-1" />
    <Pane name="Many" turns={many} class="h-40 flex-1" />
  </View>
));
