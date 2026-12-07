// Test app: Settings open over one echo machine, as the shell shows it: its window's content where the OS opens
// windows, else its pages on the app's stack (at Appearance where a page shows beside the list).
import { previewHost } from "../preview";
import { mount, View } from "nsh";
import { NavStack } from "nsh/base";
import { local } from "../app/machines";
import { openSettings, pages, settingsSection } from "../app/nav";
import { inputListeners } from "../lib/input";
import { systemWindows } from "../lib/traits";
import { Settings, SettingsPage } from "./settings";

const sample = previewHost();
if (local) {
  local.models = sample.models;
  local.health = sample.health;
}
// Appearance beside the list where there is room; the list alone where stacked.
settingsSection.set("appearance");
openSettings();
mount(() => (
  <View class="flex-1 bg-background" {...inputListeners}>
    {systemWindows ? (
      <Settings />
    ) : (
      <NavStack state={pages} class="flex-1">
        {(route) => (route.name === "settings" ? <SettingsPage section={route.section} /> : <View class="flex-1" />)}
      </NavStack>
    )}
  </View>
));
