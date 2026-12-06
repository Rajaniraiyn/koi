// Test app: the OS's token layer on one screen (src/ui/os.test.tsx): the type roles, the radii and the hairline as
// tokens, a selected sidebar row and a segmented control in the selection's fill, and a settings group.
import { mount, Text, token, View } from "nsh";
import "../settings/preferences";
import { inputListeners } from "../lib/input";
import { Row as SettingsRow, Section } from "../settings/parts";
import { Row } from "./row";
import { Segmented } from "./segmented";
import { type } from "./type";

const tokens = ["text-body", "text-label", "text-meta", "text-title", "radius", "radius-control", "radius-pane", "hairline"] as const;

mount(() => (
  <View class="flex-1 gap-4 bg-background p-6" {...inputListeners}>
    <Each of={tokens}>{(name) => <Text>{`${name()} ${token(name())}`}</Text>}</Each>
    <Text testID="body" class={type.body}>Body</Text>
    <Text testID="meta" class={type.meta}>Meta</Text>
    <View class="w-64 bg-sidebar p-2">
      <Row label="Chosen session" selected onPress={() => {}} />
    </View>
    <Segmented label="Theme" options={[{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }]} value="light" onChange={() => {}} />
    <View class="w-120">
      <Section title="Group">
        <SettingsRow label="One" />
        <SettingsRow label="Two" />
      </Section>
    </View>
  </View>
));
