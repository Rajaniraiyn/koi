import { expect, test } from "nsh/test";
import { titleOf } from "../host";
import { elapsed } from "./runs";
import { compact, dollars, usageOf } from "./usage";

test("times, counts and dollars as a status line says them", () => {
  expect([elapsed(8), elapsed(65), elapsed(3599), elapsed(4500)]).toEqual(["8s", "1m 05s", "59m 59s", "1h 15m"]);
  expect([compact(940), compact(12_400), compact(999_999), compact(1_250_000)]).toEqual(["940", "12.4k", "1M", "1.3M"]);
  expect([dollars(0.08), dollars(1.2), dollars(0.001), dollars(0)]).toEqual(["$0.08", "$1.20", "<$0.01", "$0.00"]);
});

test("a turn's usage line leaves out what the agent did not say", () => {
  expect(usageOf({ usage: { inputTokens: 900, outputTokens: 100 } })?.line).toBe("1k tokens");
  expect(usageOf({ usage: { inputTokens: 900 }, model: "gpt-6.2-sol", durationMs: 42_000 })?.line).toBe("900 tokens · gpt-6.2-sol · 42s");
  expect(usageOf({ costUsd: 0.5 })?.line).toBe("$0.50");
  expect(usageOf({ model: "opus", durationMs: 1000 })).toBeUndefined();
  expect(usageOf({ harness: "opencode", model: "provider/model" })?.line).toBe("provider/model");
  expect(usageOf({ usage: { inputTokens: 1000, inputTokenDetails: { cacheReadTokens: 400 } } })?.breakdown).toEqual(["Input tokens: 1,000", "Read from cache: 400"]);
});

test("a first prompt titles its session with its first line, cut at a word", () => {
  expect(titleOf("Fix the build\nIt fails on CI since yesterday")).toBe("Fix the build");
  const long = "Refactor the session list so that every machine's sessions sort by when they last changed";
  const title = titleOf(long);
  expect(title).toBe("Refactor the session list so that every machine's sessions…");
  expect(title.length <= 60).toBe(true);
  expect(titleOf("x".repeat(80))).toBe(`${"x".repeat(59)}…`);
});
