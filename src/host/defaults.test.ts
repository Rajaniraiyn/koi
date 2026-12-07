import { Storage } from "nsh";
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

test("harness settings are validated and stored per harness alongside shared effort", async () => {
  const defaults = createDefaults(hostStorage("defaults-test-options"), () => modes, (id) => id === "claude-code"
    ? [{ id: "maxTurns", label: "Maximum turns", kind: "number", min: 1, max: 100 }]
    : []);
  await defaults.loaded;
  defaults.change({ effort: "high", agents: { "claude-code": { options: { maxTurns: 8 } }, codex: { options: { maxTurns: 50 } } } });
  expect(defaults.of("/w").effort).toBe("high");
  expect(defaults.of("/w").agents["claude-code"].options).toEqual({ maxTurns: 8 });
  expect(defaults.of("/w").agents.codex.options).toBeUndefined();
  expect(() => defaults.change({ agents: { "claude-code": { options: { maxTurns: 0 } } } })).toThrow();
  expect(defaults.of("/w").agents["claude-code"].options).toEqual({ maxTurns: 8 });
  defaults.change({ agents: { "claude-code": { options: { maxTurns: null } } } });
  expect(defaults.of("/w").agents["claude-code"].options).toBeUndefined();
});


test("removing a harness keeps the saved settings of other harnesses", async () => {
  await Storage.setItem("host:defaults-test-removed:defaults", JSON.stringify({
    agent: "ai-sdk", effort: "high",
    agents: { "ai-sdk": { model: "other/model" }, codex: { model: "native-codex", permissionMode: "plan" } },
  }));
  const defaults = await fresh("removed");
  expect(defaults.of("/work")).toMatchObject({
    agent: "claude-code", effort: "high", agents: { codex: { model: "native-codex", permissionMode: "plan" } },
  });
});
