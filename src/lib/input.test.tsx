import { expect, open, test, type TouchPointer } from "nsh/test";
import base from "../../theme.json";
import { familyTokens, targetTokens, asVars, compactTargets } from "../theme/tokens";
import { themeOf } from "../app/theme";
import { look } from "../theme/preferences";
import { family } from "./traits";
import { coarse, hover, notePointer, pointer } from "./input";

const preview = "../ui/axes.preview.tsx";
const control = (app: Awaited<ReturnType<typeof open>>) => app.layout("id:target")?.height;
const finger = (target: string): TouchPointer[] => [{ id: 1, actions: [{ type: "down", target }, { type: "up" }] }];

test("theme.json holds the desktop family's tokens with a pointer, so the built-in theme is what a desktop shows", () => {
  const desktop = asVars({ ...familyTokens.desktop, ...targetTokens("desktop", "mouse") });
  const theme: Record<string, string> = base.cssVars.theme;
  for (const [name, value] of Object.entries(desktop)) expect([name, theme[name]]).toEqual([name, value]);
});

test("the input switches on a clear change, and the target tokens follow it", () => {
  notePointer("touch");
  expect(pointer()).toBe("touch");
  expect(coarse()).toBe(true);
  expect(hover()).toBe(false);
  const touchTheme = themeOf(look()).cssVars.theme ?? {};
  const touchTargets = targetTokens(family, "touch");
  expect(touchTheme.control).toBe(`${touchTargets.target}px`);
  expect(touchTheme.row).toBe(`${touchTargets.target}px`);
  // A drawn button and a chip keep their look and their slop tops them up to the least target.
  expect(touchTargets.button).toBeLessThan(touchTargets.target);
  expect(touchTargets["control-xs"] + 2 * touchTargets["hit-slop"]).toBe(touchTargets.target);
  expect(touchTheme["hit-slop"]).toBe(`${touchTargets["hit-slop"]}px`);
  notePointer("mouse");
  expect(pointer()).toBe("mouse");
  const mouseTheme = themeOf(look()).cssVars.theme ?? {};
  expect(mouseTheme.control).toBe("32px");
  expect(mouseTheme.row).toBe("28px");
  // The family's type scale stays whatever the input.
  expect(mouseTheme["text-body"]).toBe(touchTheme["text-body"]);
  notePointer("pen");
  expect(hover()).toBe(true);
  expect((themeOf(look()).cssVars.theme ?? {}).control).toBe("32px");
});

test("the margins follow the window's width class for a finger: Material's 16 compact, 24 from medium up", () => {
  const inset = (input: "touch" | "mouse", room: "compact" | "regular") => (themeOf(look(), input, { width: room, height: "regular" }).cssVars.theme ?? {})["space-inset"];
  expect(inset("touch", "compact")).toBe("16px");
  expect(inset("touch", "regular")).toBe("24px");
  expect(inset("mouse", "compact")).toBe(inset("mouse", "regular"));
});

test("in a short room every bar is the short one, at the input's and the density's scale", () => {
  const bar = (chosen: ReturnType<typeof look>, input: "touch" | "mouse", height: "compact" | "regular") => (themeOf(chosen, input, { width: "regular", height }).cssVars.theme ?? {}).bar;
  expect(bar(look(), "mouse", "regular")).toBe(`${targetTokens(family, "mouse").bar}px`);
  expect(bar(look(), "mouse", "compact")).toBe(`${targetTokens(family, "mouse")["bar-short"]}px`);
  expect(bar(look(), "touch", "compact")).toBe(`${targetTokens(family, "touch")["bar-short"]}px`);
  expect(bar({ ...look(), density: "compact" }, "mouse", "compact")).toBe(`${compactTargets["bar-short"]}px`);
});

test("compact density applies with a pointer only: a finger keeps its targets", () => {
  const compact = { ...look(), density: "compact" as const };
  expect((themeOf(compact, "mouse").cssVars.theme ?? {}).control).toBe(`${compactTargets.control}px`);
  expect((themeOf(compact, "touch").cssVars.theme ?? {}).control).toBe(`${targetTokens(family, "touch").target}px`);
});

test("a touch laptop: a desktop starts with the mouse's dense targets and takes touch targets after a touch", async () => {
  const app = await open(preview, { platform: "windows", width: 1100, height: 800 });
  await app.waitFor("pointer mouse");
  await app.waitFor("hovers");
  await app.waitFor("hardware keyboard");
  expect(control(app)).toBe(32);
  await app.touch(finger("text:Sessions"));
  await app.waitFor("pointer touch");
  await app.waitFor("no hover");
  await app.waitUntil(() => control(app) === 44);
  // The mouse's echo of the touch does not switch back; a real move afterwards does.
  await app.wait(1000);
  await app.hover("id:target");
  await app.waitFor("pointer mouse");
  await app.waitUntil(() => control(app) === 32);
});

test("a mouse drag is a mouse's press and keeps the pointer's targets", async () => {
  const app = await open(preview, { platform: "macos", width: 1100, height: 800 });
  await app.waitFor("pointer mouse");
  await app.drag("text:Sessions", { x: 0, y: 40 });
  await app.wait(50);
  expect(app.shows("pointer mouse")).toBe(true);
  expect(control(app)).toBe(32);
});

test("a phone starts with its OS's touch targets, a soft keyboard and no hover", async () => {
  const android = await open(preview, { platform: "android", width: 390, height: 844 });
  await android.waitFor("pointer touch");
  await android.waitFor("no hover");
  await android.waitFor("soft keyboard");
  expect(control(android)).toBe(48);
  const ios = await open(preview, { platform: "ios", width: 390, height: 844 });
  await ios.waitFor("pointer touch");
  expect(control(ios)).toBe(44);
});

test("a shortcut on a phone, which only a hardware keyboard fires, turns on the hardware keyboard's affordances", async () => {
  const app = await open(preview, { platform: "ios", width: 390, height: 844 });
  await app.waitFor("soft keyboard");
  await app.keyboard.press("mod+k");
  await app.waitFor("hardware keyboard");
});
