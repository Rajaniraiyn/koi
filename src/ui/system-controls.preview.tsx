// Test app: the settings switch and the segmented control, to show which one the OS's conventions pick
// (src/ui/system-controls.test.tsx).
import { mount, View } from "nsh";
import "../app/theme";
import { SwitchRow } from "../settings/parts";
import { Segmented } from "./segmented";

mount(() => (
  <View class="flex-1 gap-4 bg-background p-6">
    <SwitchRow label="Notify" checked onChange={() => {}} />
    <Segmented label="Theme" options={[{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }]} value="light" onChange={() => {}} />
  </View>
));
