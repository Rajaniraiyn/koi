import { expect, test } from "nsh/test";
import { readdir, readFile } from "fs/promises";
import { agentIds, agents } from "../host";
import { hasBrandIcon, harnessIcon } from "./harness-icon";

const svgOf = (uri: string) => decodeURIComponent(uri.slice(uri.indexOf(",") + 1));

test("every registered harness has its own brand mark", () => {
  const marks = agentIds.map((id) => harnessIcon(id));
  for (const id of agentIds) expect(hasBrandIcon(id)).toBe(true);
  expect(new Set(marks).size).toBe(agentIds.length);
  expect(agentIds).toContain("opencode");
});

test("every mark is an SVG drawn in currentColor, so it follows dark and light", () => {
  for (const mark of [...agentIds.map((id) => harnessIcon(id)), harnessIcon("my-agent"), harnessIcon("")]) {
    expect(mark.startsWith("data:image/svg+xml,")).toBe(true);
    const svg = svgOf(mark);
    expect(svg).toContain("currentColor");
    expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
  }
});

test("an unknown harness falls back to its name's initial, and to a generic mark without one", () => {
  expect(hasBrandIcon("goose")).toBe(false);
  expect(harnessIcon("goose")).toBe(harnessIcon("gemini-cli", "Goose"));
  expect(harnessIcon("goose")).not.toBe(harnessIcon("qwen"));
  for (const letter of "abcdefghijklmnopqrstuvwxyz") expect(svgOf(harnessIcon(letter))).toContain("<path");
  expect(harnessIcon("")).toBe(harnessIcon("123"));
  expect(harnessIcon("")).not.toBe(harnessIcon("goose"));
});

const src = new URL("..", import.meta.url).pathname;

async function sources(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "harness" ? sources(`${dir}${entry.name}/`) : [`${dir}${entry.name}`])));
  return nested.flat().filter((file) => /\.tsx?$/.test(file) && !/\.(test|preview)\./.test(file) && !file.includes(".nsh"));
}

test("no surface keeps a mapping of its own: each asks harnessIcon and none reads the brand constants", async () => {
  const texts = new Map<string, string>();
  for (const file of await sources(src)) {
    if (file.includes("/harness/") || file.includes("/.nsh/") || file.includes("/theme/")) continue;
    texts.set(file.slice(src.length), await readFile(file, "utf8"));
  }
  const where = (pattern: RegExp) => [...texts].filter(([, text]) => pattern.test(text)).map(([file]) => file);
  const users = where(/\bharnessIcon\(/);
  for (const surface of ["app/palette.ts", "composer/model-picker.tsx", "composer/model-list.tsx", "settings/general.tsx", "settings/settings.tsx", "conversation/agents-row.tsx"]) expect(users).toContain(surface);
  expect(where(/import[^;]*\b(Claude|OpenAI|OpenCode)\b[^;]*from "[^"]*\/icons"/).sort()).toEqual(["ui/glyph.tsx", "ui/harness-icon.tsx"]);
  for (const id of agentIds) expect("icon" in agents[id]).toBe(false);
});
