// Test app: Settings open over one echo machine, as the shell shows it: its window's content where the OS opens
// windows, else its pages on the app's stack (at Appearance where a page shows beside the list).
import { previewHost } from "../preview";
// The app loads the conversation first: its modules import each other in that order.
import "../conversation/conversation";
import { host, mount, View } from "nsh";
import { SessionStore } from "koi-store";
import { NavStack } from "nsh/base";
import { local } from "../app/machines";
import { openSettings, pages, settingsSection } from "../app/nav";
import { inputListeners } from "../lib/input";
import { systemWindows } from "../lib/traits";
import { sessionStore } from "../host/session-store";
import { Settings, SettingsPage } from "./settings";

const sample = previewHost();
if (local) {
  local.models = sample.models;
  local.health = sample.health;
  if (host.params.usage) {
    const store = sessionStore(local.id, SessionStore.inMemory());
    const now = Date.now();
    const seed = store.save({
      id: "usage", workspace: "/work", title: "Usage example", agent: "codex", status: "ready",
      permissionMode: "default", waiting: false, updated: now, queue: [],
    }, undefined, undefined, undefined, [
      { id: "a", role: "assistant", parts: [], metadata: { completedAt: now - 2 * 86_400_000, harness: "codex", model: "gpt-example", usage: { totalTokens: 12_000 } } },
      { id: "b", role: "assistant", parts: [], metadata: { completedAt: now - 10 * 86_400_000, harness: "claude-code", model: "opus-example", usage: { totalTokens: 7_000 }, costUsd: 0.12 } },
    ]);
    local.usageOverview = async (filter) => {
      await seed;
      return store.usageOverview(filter);
    };
  }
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
