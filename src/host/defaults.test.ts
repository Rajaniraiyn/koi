import { expect, test } from "nsh/test";
import { createDefaults } from "./defaults";
import { hostStorage } from "./storage";
import type { PermissionMode } from "../harness";

const modes: PermissionMode[] = [
  { id: "default", label: "Default", description: "", isDefault: true },
  { id: "plan", label: "Plan", description: "" },
  { id: "bypass", label: "Bypass", description: "", dangerous: true },
];

const fresh = async (name: string) => {
  const defaults = createDefaults(hostStorage(`defaults-test-${name}`), () => modes);
  await defaults.loaded;
  return defaults;
};

test("a workspace's last mode carries over to its next session", async () => {
  const defaults = await fresh("carries");
  defaults.remember({ workspace: "/w", agent: "claude-code", permissionMode: "plan" });
  expect(defaults.of("/w").agents["claude-code"].permissionMode).toBe("plan");
});

test("a dangerous mode a session used does not carry over to the next", async () => {
  const defaults = await fresh("dangerous");
  defaults.remember({ workspace: "/w", agent: "claude-code", permissionMode: "bypass" });
  expect(defaults.of("/w").agents["claude-code"].permissionMode).toBe("default");
});

test("a dangerous mode chosen as the machine's default still applies", async () => {
  const defaults = await fresh("machine");
  defaults.change({ agents: { "claude-code": { permissionMode: "bypass" } } });
  defaults.remember({ workspace: "/w", agent: "claude-code", permissionMode: "bypass" });
  expect(defaults.of("/w").agents["claude-code"].permissionMode).toBe("bypass");
});
