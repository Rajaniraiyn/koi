import { expect, test } from "nsh/test";
import { agents } from "../host/agents";
import { fakeSystem } from "../host/testing";
import { claudePromptCache } from "./claude-code";
import { claudeLaunchOptions, launchSettings } from "./claude-options";
import { codexLaunchCommand } from "./codex-server";
import { optionSchema } from "./settings";

const request = (cacheWrite5m: number, cacheWrite1h: number) => ({ lastRequest: { tokens: 250_000, cacheWrite5m, cacheWrite1h } });

test("Claude's cache life is read from what its last request wrote: 1 hour, else 5 minutes, else unknown", () => {
  expect(claudePromptCache(request(0, 80_000))).toEqual({ ttlMs: 3_600_000, tokens: 250_000 });
  expect(claudePromptCache(request(900, 0))).toEqual({ ttlMs: 300_000, tokens: 250_000 });
  // Both lifetimes written: the longer one is the cache's.
  expect(claudePromptCache(request(900, 80_000))?.ttlMs).toBe(3_600_000);
  // A request served wholly from the cache wrote nothing: unknown, so nothing is suggested.
  expect(claudePromptCache(request(0, 0))).toBeUndefined();
  expect(claudePromptCache({})).toBeUndefined();
  expect(claudePromptCache({ lastRequest: "none" })).toBeUndefined();
});

test("each harness declares what it can say of its context: Claude Code and Codex compact, only Claude Code has a cache life, ACP declares nothing yet", () => {
  expect(agents["claude-code"].harness.context?.compact).toBe(true);
  expect(agents["claude-code"].harness.context?.promptCache).toBe(claudePromptCache);
  expect(agents.codex.harness.context?.compact).toBe(true);
  expect(agents.codex.harness.context?.promptCache).toBeUndefined();
  expect(agents.opencode.harness.context).toBeUndefined();
});

test("Claude's auto-compact window is a native launch setting, set only when chosen and within Claude Code's range", async () => {
  const { sandbox } = fakeSystem().system;
  const none = await launchSettings(sandbox, undefined, undefined, claudeLaunchOptions({}));
  expect("autoCompactWindow" in none).toBe(false);
  expect(await launchSettings(sandbox, undefined, undefined, claudeLaunchOptions({ autoCompactWindow: 300_000 }))).toMatchObject({ autoCompactWindow: 300_000 });
  expect(() => claudeLaunchOptions({ autoCompactWindow: 50_000 })).toThrow();
  const field = agents["claude-code"].harness.options?.find((option) => option.id === "autoCompactWindow");
  expect(field?.kind).toBe("number");
  expect(field && optionSchema(field).safeParse(100_000).success).toBe(true);
  expect(field && optionSchema(field).safeParse(1_000_001).success).toBe(false);
  // It restarts Claude Code, and its text says so.
  expect(field?.detail).toContain("cold resume");
});

test("Codex's auto-compact token limit is its own config key on the app server's command, set only when chosen", () => {
  expect(codexLaunchCommand({})).not.toContain("model_auto_compact_token_limit");
  expect(codexLaunchCommand({ autoCompactTokenLimit: 120_000 })).toContain("-c model_auto_compact_token_limit=120000");
  expect(agents.codex.harness.options?.some((option) => option.id === "autoCompactTokenLimit" && option.kind === "number")).toBe(true);
});
