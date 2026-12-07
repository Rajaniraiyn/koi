import { expect, open, test } from "nsh/test";
import { joinCommand, splitCommand } from "./sandbox";

test("commands split like a shell's, without running one", () => {
  const argv = ["claude", "-p", "--append-system-prompt", `it's "fine"`, "--x=a b", ""];
  expect(splitCommand(joinCommand(argv))).toEqual(argv);
  expect(splitCommand(`a "b \\"c\\"" d\\ e`)).toEqual(["a", `b "c"`, "d e"]);
  expect(() => splitCommand("claude && rm -rf /")).toThrow();
});

test("the sandbox runs the agent CLIs, and the Agent SDK talks to claude through it", async () => {
  const app = await open("./probe.preview.tsx", { platform: "linux" });
  await app.waitFor("text:/^models/", { timeout: 60000 });
  await app.waitFor("text:/^codex/", { timeout: 30000 });
  const texts = app.texts();
  console.log(texts.join(" | "));
  expect(texts.some((t) => /^claude 0 \d/.test(t))).toBe(true);
  expect(texts.some((t) => /^codex 0 codex-cli \d/.test(t))).toBe(true);
  expect(texts.some((t) => /^models [1-9]/.test(t))).toBe(true);
  await app.waitFor("text:/^health claude/", { timeout: 30000 });
  await app.waitFor("text:/^health codex/", { timeout: 30000 });
  for (const name of ["claude", "codex"]) {
    const line = app.texts().find((t) => t.startsWith(`health ${name} {`)) ?? "";
    const health = JSON.parse(line.slice(`health ${name} `.length));
    expect(health.installed).toBe(true);
    expect(/^\d+\.\d+/.test(health.version)).toBe(true);
  }
});
