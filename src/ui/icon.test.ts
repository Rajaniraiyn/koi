import { expect, test } from "nsh/test";
import * as icon from "./icon";
import { drawingsOf, selectedOf, symbolOf } from "./icon-sets/draw";
import { OpenAI } from "./icons";

const svgOf = (uri: string) => decodeURIComponent(uri.slice(uri.indexOf(",") + 1));
const icons = Object.entries(icon);

test("every icon is drawn in every set Koi draws from, in currentColor", () => {
  expect(icons.length).toBeGreaterThan(90);
  for (const [, drawing] of icons) {
    const drawings = drawingsOf(drawing);
    expect(drawings).toBeDefined();
    for (const uri of [drawing, drawings?.material, drawings?.fluent, drawings?.lucide, drawings?.selected?.material].filter((uri) => uri !== undefined)) {
      expect(uri.startsWith("data:image/svg+xml,")).toBe(true);
      const svg = svgOf(uri);
      expect(svg).toContain("currentColor");
      expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
    }
  }
});

test("meanings are told apart: two names share a drawing only when they mean the same thing", () => {
  const byDrawing = new Map<string, string[]>();
  for (const [name, drawing] of icons) byDrawing.set(drawing, [...(byDrawing.get(drawing) ?? []), name]);
  const shared = [...byDrawing.values()].filter((names) => names.length > 1).map((names) => names.sort().join(" "));
  expect(shared).toContain("arrowUp send");
  for (const names of shared) expect(["arrowUp send", "arrowLeft back", "back chevronLeft"]).toContain(names);
});

test("an icon carries its SF Symbol for Apple's own surfaces; a brand mark has none", () => {
  expect(symbolOf(icon.newChat)).toBe("square.and.pencil");
  expect(symbolOf(icon.more)).toBe("ellipsis");
  expect(symbolOf(OpenAI)).toBeUndefined();
  expect(symbolOf(undefined)).toBeUndefined();
});

test("a selected control's icon is its set's selected drawing where the meaning has one, else the icon itself", () => {
  // Lucide (this run's set) names none, so every icon stays itself; Material's filled symbol stands for settings.
  expect(drawingsOf(icon.settings)?.selected?.material).toBeDefined();
  expect(drawingsOf(icon.settings)?.selected?.material).not.toBe(drawingsOf(icon.settings)?.material);
  expect(selectedOf(icon.settings)).toBe(icon.settings);
  expect(selectedOf(OpenAI)).toBe(OpenAI);
});
