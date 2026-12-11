import type { TouchPointer } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { accents, palettes } from "../theme/palettes";
import { themeOf } from "../app/theme";
import { look } from "../theme/preferences";
import { desktop } from "../forms";

test("Settings opens from the sidebar, switches the scheme and the accent, and closes", async () => {
  const app = await open("../../app.tsx", desktop.macos);
  await app.press("label:Settings");
  await app.waitFor("text:New sessions");
  for (const page of ["General", "Appearance", "Keyboard", "Harnesses", "Devices", "About"]) expect(app.shows(`label:${page}`)).toBe(true);
  expect(app.shows("label:Claude Code")).toBe(false);
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  const saved = () => JSON.parse(app.storage().appearance ?? "{}");
  await app.press("text:Dark");
  await app.waitUntil(() => saved().scheme === "dark");
  await app.press("label:Blue");
  await app.waitUntil(() => saved().accent === "blue");
  // Kept between launches.
  await app.reopen();
  await app.press("label:Settings");
  await app.waitFor("text:Accent");
  expect(saved()).toMatchObject({ scheme: "dark", accent: "blue" });
  // Escape closes its window once it has the keyboard, as a press in it gives it.
  await app.press("label:Appearance");
  await app.keyboard.press("escape");
  await app.waitFor("text:Accent", { state: "gone" });
});

test("General keeps what Return does and which notifications show", async () => {
  const app = await open("../../app.tsx", desktop.linux);
  await app.press("label:Settings");
  await app.waitFor("text:Send with");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  await app.press("label:Notify when a session finishes");
  await app.waitUntil(() => saved().notifyOn?.finished === false);
  await app.press("text:Ctrl+Enter");
  await app.waitUntil(() => saved().sendKey === "mod+enter");
  await app.press("label:Keyboard");
  await app.waitFor("text:Focus the composer");
});

test("a phone lists Settings' pages and pushes each over the list", async () => {
  const app = await open("../../app.tsx", { platform: "ios" });
  // The desktops' `header` draws over the system header's button headlessly (see shell.test.tsx): press its own.
  await app.press("label:Sessions >> nth=1");
  await app.press("label:Settings");
  // The drawer gone, the list of pages under its large title.
  await app.waitFor("text:No machines yet", { state: "gone" });
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  expect(app.shows("label:Keyboard")).toBe(false);
  await app.press("label:Back");
  await app.waitFor("label:Devices");
});

test("a compact Settings detail gains a sidebar when widened and keeps its navigation when narrowed", async () => {
  const app = await open("./settings.preview.tsx", { platform: "android", width: 390, height: 844 });
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  await app.setViewport(1100, 800);
  await app.waitFor("label:Devices");
  expect(app.shows("text:Accent")).toBe(true);
  await app.press("label:Harnesses");
  await app.waitFor("label:Search harnesses");
  await app.type("label:Search harnesses", "Claude");
  await app.setViewport(390, 844);
  await app.waitFor("label:Search harnesses");
  expect(app.value("label:Search harnesses")).toBe("Claude");
  expect(app.shows("label:Devices")).toBe(false);
  await app.press("label:Claude Code");
  await app.waitFor("text:No machine connected");
  await app.back();
  await app.waitFor("label:Search harnesses");
  expect(app.value("label:Search harnesses")).toBe("Claude");
  await app.back();
  await app.waitFor("label:Devices");
  await app.setViewport(1100, 800);
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  await app.back();
  await app.waitFor("label:Devices", { state: "gone" });
});

test("harness pages show and save their own options", async () => {
  const app = await open("../../app.tsx", desktop.linux);
  await app.press("label:Settings");
  await app.press("label:Harnesses");
  await app.type("label:Search harnesses", "claude");
  expect(app.shows("label:Codex")).toBe(false);
  await app.press("label:Claude Code");
  await app.waitFor("label:API base URL");
  await app.type("label:API base URL", "https://gateway.example.test/anthropic");
  await app.press("label:Save API base URL");
  const saved = () => JSON.parse(app.storage()["host:this:defaults"] ?? "{}").agents;
  await app.waitUntil(() => saved()?.["claude-code"]?.options?.apiBaseURL === "https://gateway.example.test/anthropic");
  await app.press("label:Artifacts");
  await app.waitUntil(() => saved()?.["claude-code"]?.options?.artifacts === true);
  expect(app.shows("label:Image generation")).toBe(false);
  await app.press("label:All harnesses");
  await app.press("label:Codex");
  await app.waitFor("label:Service tier");
  expect(app.shows("label:API base URL")).toBe(true);
  await app.press("label:Image generation");
  await app.waitUntil(() => saved()?.codex?.options?.imageGeneration === true);
  expect(app.shows("label:App connectors")).toBe(true);
  expect(app.shows("label:Browser use")).toBe(true);
  expect(app.shows("label:Artifacts")).toBe(false);
});

test("a machine's defaults start the sessions of workspaces that remember nothing", async () => {
  const host = createHost("test", "test", echoHarnesses);
  await host.setDefaults({ agent: "codex", agents: { codex: { model: "gpt-x", permissionMode: "plan" } } });
  const fresh = await host.workspaceDefaults("/fresh");
  expect(fresh.agent).toBe("codex");
  expect(fresh.agents.codex).toEqual({ model: "gpt-x", permissionMode: "plan" });
  expect((await host.defaults()).lastUsed).toBe(false);
  // A workspace whose session used Claude Code remembers it, over the machine's.
  const id = await host.createSession("/used");
  await host.setAgent(id, "claude-code");
  expect((await host.workspaceDefaults("/used")).agent).toBe("claude-code");
  expect((await host.workspaceDefaults("/other")).agent).toBe("codex");
  // An unknown mode is not kept; null gives back the last used agent and the agent's own model.
  await host.setDefaults({ agent: null, agents: { codex: { model: null, permissionMode: "nope" } } });
  const back = await host.defaults();
  expect(back.lastUsed).toBe(true);
  expect(back.agents.codex).toEqual({ model: undefined, permissionMode: "plan" });
});

test("native discovery follows catalog-affecting settings and keeps other changes cached", async () => {
  let asked = 0;
  const host = createHost("catalog-test", "catalog-test", {
    ...echoHarnesses,
    codex: { ...echoHarnesses.codex, harness: {
      ...echoHarnesses.codex.harness,
      options: [
        { id: "appConnectors", label: "App connectors", kind: "switch", refreshCatalog: true },
        { id: "unrelated", label: "Unrelated setting", kind: "switch" },
      ],
      async commands(_sandbox, _workspace, options) {
        asked++;
        return options?.appConnectors ? [{ name: "connector", kind: "command" }] : [];
      },
    } },
  });
  expect(await host.slashCommands("codex", "/work")).toEqual([]);
  await host.setDefaults({ agents: { codex: { options: { unrelated: true } } } });
  expect(await host.slashCommands("codex", "/work")).toEqual([]);
  expect(asked).toBe(1);
  await host.setDefaults({ agents: { codex: { options: { appConnectors: true } } } });
  expect(await host.slashCommands("codex", "/work")).toEqual([{ name: "connector", kind: "command" }]);
  expect(asked).toBe(2);
});

test("Settings' window is titled with its page, leaves closing to the desktop (its own bar, or a tiling one's keys) and Escape", async () => {
  const app = await open("../../app.tsx", { platform: "linux", width: 1100, height: 760 });
  await app.press("label:Settings");
  await app.waitFor("text:New sessions");
  await app.waitUntil(() => app.window("settings").state()?.visible === true);
  // Never so narrow that its pages collapse to icons.
  expect(app.window("settings").state()?.contentBounds.size.width).toBeGreaterThanOrEqual(640);
  await app.press("label:Appearance");
  await app.waitFor("role:header[Appearance]");
  expect(app.shows("label:Close settings")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.window("settings").state() === null);
});

const preview = "./settings.preview.tsx";

test("Usage plots daily totals and filters by harness and date", async () => {
  const app = await open(preview, { platform: "linux", width: 1000, height: 800, host: { params: { usage: true } } });
  await app.press("role:button[Usage]");
  await app.waitFor("label:Daily tokens");
  await app.waitFor("text:19k");
  await app.press("label:Chart metric");
  await app.press("role:option[Reported cost]");
  await app.waitFor("label:Daily reported cost");
  await app.press("label:Usage model");
  await app.press("role:option[opus-example]");
  await app.waitFor("text:7k");
  await app.press("label:Usage harness");
  await app.press("role:option[Codex]");
  await app.waitFor("text:12k");
  expect(app.shows("text:opus-example")).toBe(false);
  await app.press("label:Usage dates");
  await app.press("text:Last 7 days");
  await app.waitFor("label:Usage harness >> text:Codex");
  await app.press("label:Usage harness");
  await app.press("role:option[All harnesses]");
  await app.waitFor("text:12k");
  expect(app.shows("text:opus-example")).toBe(false);
});
const prompt = "text:Why does the config test fail in CI?";

test("Linux model defaults can be searched, chosen, and reset", async () => {
  const app = await open(preview, { platform: "linux", width: 1100, height: 760 });
  const model = "label:Claude Code default model";
  await app.press("label:Harnesses");
  await app.press("label:Claude Code");
  await app.press(model);
  await app.waitFor("label:Search models");
  await app.type("label:Search models", "sonnet");
  await app.waitFor("role:option[Sonnet 5.5]");
  expect(app.shows("role:option[Opus 5.5]")).toBe(false);
  await app.press("role:option[Sonnet 5.5]");
  await app.waitFor(`${model} >> text:Sonnet 5.5`);
  await app.press(model);
  await app.waitFor("role:option[Harness default · Opus 5.5]");
  await app.press("role:option[Harness default · Opus 5.5]");
  await app.waitFor(`${model} >> text:Harness default · Opus 5.5`);
});

// On Windows: its segmented controls are Koi's to press headless (macOS's are AppKit's), and it has code fonts (Linux's
// is the desktop's).
const windows = { ...desktop.linux, platform: "windows" } as const;

test("Appearance's palette, sizes, line height, code font and density apply at once, and are kept for the next launch", async () => {
  const app = await open(preview, windows);
  await app.waitFor("label:Text preview");
  const saved = () => JSON.parse(app.storage().appearance ?? "{}");
  expect(app.spanStyle(prompt).fontSize).toBe(14);
  expect(Math.round(app.spanStyle(prompt).lineHeight ?? 0)).toBe(Math.round(14 * 1.625));
  await app.press("label:Slate");
  await app.waitUntil(() => saved().palette === "slate");
  expect(app.viewStyle("label:Text preview")?.backgroundColor).toMatch(/^#ffffff/i);
  await app.press("label:Reply text size");
  await app.press("label:16 pt");
  await app.waitUntil(() => app.spanStyle(prompt).fontSize === 16);
  await app.press("label:Line height >> text:Compact");
  await app.waitUntil(() => saved().leading === "compact");
  expect(app.spanStyle(prompt).lineHeight).toBe(16 * 1.5);
  await app.press("label:Code font");
  await app.press("label:Cascadia Mono");
  await app.waitUntil(() => saved().codeFont === "Cascadia Mono, Consolas");
  await app.press("label:Density >> text:Compact");
  await app.waitUntil(() => saved().density === "compact");
  await app.press("label:Conversation background >> text:Gradient");
  await app.waitUntil(() => saved().conversationBackground === "gradient");
  // The next launch starts with them.
  const again = await open(preview, { ...windows, storage: app.storage() });
  await again.waitUntil(() => again.spanStyle(prompt).fontSize === 16);
  expect(again.viewStyle("label:Text preview")?.backgroundColor).toMatch(/^#ffffff/i);
  // Reset gives back Koi's own.
  await again.press("label:Reset appearance");
  await again.waitUntil(() => again.spanStyle(prompt).fontSize === 14);
  expect(JSON.parse(again.storage().appearance ?? "{}")).toMatchObject({ palette: "koi", density: "comfortable", codeFont: "", conversationBackground: "plain" });
});

test("what the conversation and the sidebar show is kept with the preferences", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor("text:Conversation");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  const conversation = "label:Conversation preview";
  const group = `${conversation} >> role:button[Ran 1 command and read 1 file]`;
  await app.waitFor(group);
  expect(app.accessibility(group)?.expanded).toBe(true);
  await app.press("label:Expand tool groups");
  await app.waitUntil(() => saved().expandTools === false);
  expect(app.accessibility(group)?.expanded).toBe(false);
  await app.press("label:Show reasoning");
  await app.waitUntil(() => saved().showReasoning === false);
  await app.press("label:Tool activity");
  await app.press("text:Zen");
  await app.waitUntil(() => saved().activity === "zen");
  await app.waitFor(`${conversation} >> text:The test now finds its configuration from any folder.`);
  expect(app.shows(`${conversation} >> text:/I’ll check/`)).toBe(false);
  expect(app.shows(group)).toBe(false);
  expect(app.shows("label:Expand tool groups")).toBe(false);
  await app.press("label:Wrap long lines");
  await app.waitUntil(() => saved().wrapLines === true);
  await app.press("label:Diff layout >> text:Split");
  await app.waitUntil(() => saved().diffLayout === "split");
  expect(app.shows("id:session-preview-time")).toBe(true);
  await app.press("label:Session times >> text:Off");
  await app.waitUntil(() => saved().times === "off");
  expect(app.shows("id:session-preview-time")).toBe(false);
});

test("the prompt tracker is on until Settings turns it off, and the choice is kept", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor("label:Prompt tracker");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  expect(app.accessibility("label:Prompt tracker")?.checked).toBe("true");
  await app.press("label:Prompt tracker");
  await app.waitUntil(() => saved().promptTracker === false);
  expect(app.accessibility("label:Prompt tracker")?.checked).toBe("false");
  await app.press("label:Prompt tracker");
  await app.waitUntil(() => saved().promptTracker === true);
});

test("each platform offers only what it can honour", async () => {
  // Linux's monospace font is the desktop's: no code font; a pointer's density and width.
  const linux = await open(preview, { platform: "linux", width: 1100, height: 760 });
  await linux.waitFor("text:Density");
  expect(linux.shows("label:Code font")).toBe(false);
  // A stacked phone keeps its touch targets and its one column: no density, pane or width, but its corners and the
  // diff layout (for a panel wide enough, turned); iOS's code fonts are there.
  const ios = await open(preview, { platform: "ios" });
  await ios.press("label:Appearance");
  await ios.waitFor("text:Code font");
  expect(ios.shows("text:Density")).toBe(false);
  expect(ios.shows("text:Corners")).toBe(true);
  expect(ios.shows("label:Main pane") || ios.shows("label:Conversation width")).toBe(false);
  expect(ios.shows("text:Diff layout")).toBe(true);
  const android = await open(preview, { platform: "android" });
  await android.press("label:Appearance");
  await android.waitFor("text:Reply text size");
  expect(android.shows("text:Code font")).toBe(false);
});

/** WCAG's contrast of two `#rrggbb` colors. */
function contrast(one: string, other: string) {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const c = parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test("every palette keeps its text readable on its surfaces, in both schemes, with every accent", () => {
  for (const palette of palettes)
    for (const accent of accents) {
      const theme = themeOf({ ...look(), palette: palette.id, accent: accent.id });
      for (const mode of ["light", "dark"] as const) {
        const vars = theme.cssVars[mode] ?? {};
        const color = (name: string) => {
          let value = String(vars[name]);
          while (value.startsWith("var(--")) value = String(vars[value.slice(6, -1)]);
          return value;
        };
        const at = `${palette.id} ${mode}`;
        for (const surface of ["background", "card", "sidebar", "muted", "raised"]) expect([at, surface, contrast(color("foreground"), color(surface)) >= 7]).toEqual([at, surface, true]);
        for (const surface of ["background", "card", "sidebar", "muted"]) expect([at, surface, contrast(color("muted-foreground"), color(surface)) >= 4.5]).toEqual([at, surface, true]);
        for (const surface of ["background", "card", "sidebar"]) expect([at, surface, contrast(color("faint"), color(surface)) >= 3]).toEqual([at, surface, true]);
        // A button's label on the accent, and the accent as a mark on the page.
        expect([at, accent.id, contrast(color("primary-foreground"), color("primary")) >= 3, contrast(color("primary"), color("background")) >= 3]).toEqual([at, accent.id, true, true]);
      }
    }
});

test("kept settings of an older or newer Koi cost only their own unfit fields", async () => {
  const storage = {
    // Palette gone from this Koi, a size not offered, a field of its own, the rest fine.
    appearance: JSON.stringify({ scheme: "dark", palette: "midnight", proseSize: 99, accent: "blue", future: true }),
    preferences: JSON.stringify({ sendKey: "mod+enter", followUp: "never", notifyOn: { finished: false }, times: "off", unknown: 1 }),
  };
  const app = await open(preview, { ...desktop.linux, storage });
  await app.waitFor("label:Text preview");
  await app.waitUntil(() => app.spanStyle(prompt).fontSize === 14);
  // Kept again on the first change, the unfit fields as their defaults.
  await app.press("label:Light");
  await app.waitUntil(() => JSON.parse(app.storage().appearance ?? "{}").scheme === "light");
  expect(JSON.parse(app.storage().appearance ?? "{}")).toMatchObject({ palette: "koi", proseSize: 14, accent: "blue" });
  await app.press("label:Wrap long lines");
  await app.waitUntil(() => JSON.parse(app.storage().preferences ?? "{}").wrapLines === true);
  expect(JSON.parse(app.storage().preferences ?? "{}")).toMatchObject({ sendKey: "mod+enter", followUp: "steer", notifyOn: { finished: false, approval: true }, times: "off" });
});

test("on a 390-point phone Settings lines up: titles, rows and the page's description share one edge, and controls wrap under their labels", async () => {
  for (const platform of ["ios", "android"] as const) {
    const app = await open(preview, { platform, width: 390, height: 844 });
    await app.press("label:Appearance");
    await app.waitFor("text:Accent");
    const edge = (selector: string) => app.layout(selector)?.x;
    const lead = edge("text:How Koi looks on this device.");
    expect(edge("text:Theme")).toBe(lead);
    expect(edge("text:Accent")).toBe(lead);
    // iOS's inset cards keep the page's margin; Android's list reaches the edges, its text 16 points in.
    expect(lead).toBe(platform === "ios" ? 32 : 16);
    // The three theme previews share a row.
    const ys = ["text:System", "text:Light", "text:Dark"].map((each) => `label:Theme >> ${each}`).map((selector) => app.layout(selector)?.y);
    expect(new Set(ys).size).toBe(1);
    // A short choice is a row showing its value, which opens the picker; it keeps the row's width.
    expect(app.layout("text:Line height")?.width ?? 0).toBeGreaterThan(100);
    expect(Math.abs((app.layout("text:Relaxed")?.y ?? 0) - (app.layout("text:Line height")?.y ?? 99))).toBeLessThan(4);
    await app.press("label:Line height");
    await app.waitFor("role:menuitemradio[Compact]");
    expect(app.shows("label:Line height sheet height")).toBe(true);
  }
});

test("a Mac's Settings keeps the Mac's look: labels in the HIG's 13-point body, beside their controls", async () => {
  const app = await open(preview, desktop.macos);
  await app.waitFor("text:Line height");
  expect(app.spanStyle("text:Line height").fontSize).toBe(13);
  // Its segmented controls are AppKit's, which headless draws nothing of; a pop-up row's value stands in.
  const label = app.layout("text:Code font");
  const control = app.layout("label:Code font >> text:System");
  if (!label || !control) throw new Error("no layout");
  expect(control.y).toBe(label.y);
});

// Space: the page measures its own room. In a 640-point Settings window the page beside the list is about 416 points,
// compact, so a wide control goes under its label; in a wide window it sits beside it.
test("Settings' page reads its own room, not the window's: a narrow page stacks its rows' controls", async () => {
  const below = async (width: number) => {
    const app = await open(preview, { platform: "linux", width, height: 760 });
    await app.waitFor("text:Accent");
    const label = app.layout("text:Accent");
    const swatch = app.layout("label:Orange");
    if (!label || !swatch) throw new Error("no layout");
    return swatch.y > label.y + label.height;
  };
  expect(await below(640)).toBe(true);
  expect(await below(1100)).toBe(false);
});

// Input: density is offered where a pointer is the likely input or is in use, whatever the device. A touch laptop
// keeps the row after a finger's tap (it would vanish under the finger otherwise), and its targets follow the finger.
test("a touch laptop keeps the density choice after a finger's tap, while its targets take the finger's sizes", async () => {
  const app = await open(preview, { platform: "windows", width: 1100, height: 760 });
  await app.waitFor("text:Density");
  await app.touch([{ id: 1, actions: [{ type: "down", target: "text:Accent" }, { type: "up" }] }]);
  await app.waitUntil(() => (app.layout("label:Orange")?.height ?? 0) === 32);
  expect(app.shows("text:Density")).toBe(true);
});

// Content/state: the chosen page's row keeps its fill under the pointer (`aria-selected:` outranks `hover:`).
test("selection precedence: a hovered selected Settings row keeps the selection's fill", async () => {
  const app = await open(preview, desktop.macos);
  await app.waitFor("text:Accent");
  const fill = (selector: string) => app.viewStyle(selector)?.backgroundColor ?? undefined;
  const selected = fill("role:button[Appearance]");
  expect(selected).toBeDefined();
  await app.hover("role:button[General]");
  await app.waitUntil(() => fill("role:button[General]") !== undefined);
  expect(fill("role:button[General]")).not.toBe(selected);
  await app.hover("role:button[Appearance]");
  await app.waitUntil(() => fill("role:button[General]") === undefined);
  expect(fill("role:button[Appearance]")).toBe(selected);
});

test("Sounds is off until switched on under Notifications; switching it on plays the clip once, quietly", async () => {
  const app = await open("../../app.tsx", desktop.linux);
  await app.press("label:Settings");
  await app.waitFor("label:Play sounds");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  expect(app.accessibility("label:Play sounds")?.checked).toBe("false");
  expect(app.audio().filter((call) => call.command === "play")).toEqual([]);
  await app.press("label:Play sounds");
  await app.waitUntil(() => saved().sounds === true);
  await app.waitUntil(() => app.audio().some((call) => call.command === "play"));
  const plays = app.audio().filter((call) => call.command === "play");
  expect(plays).toHaveLength(1);
  expect(plays[0].volume).toBeLessThan(1);
});

test("a page row of the list takes the keyboard's focus and opens on Enter and Space", async () => {
  const app = await open(preview, { platform: "linux", width: 390, height: 844 });
  await app.waitFor("label:Devices");
  // The search field is the first stop, as Windows' Settings' search box is; the first page's row the next.
  await app.keyboard.press("tab");
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor("text:Send with");
  await app.keyboard.press("escape");
  await app.waitFor("label:Devices");
  await app.keyboard.press("space");
  await app.waitFor("text:Send with");
});

// A page's name beside its icon: a pointer's narrow rail is icons with tooltips; a finger has none, so it keeps the names.
const touched = (target: string): TouchPointer[] => [{ id: 1, actions: [{ type: "down", target }, { type: "up" }] }];

test("a narrow pane's rail is icons with a pointer, and keeps the page names under a finger", async () => {
  const pointer = await open("./settings.preview.tsx", { platform: "linux", width: 600, height: 800 });
  await pointer.waitFor("label:Appearance");
  expect(pointer.layout("label:Appearance >> nth=0")?.width ?? 0).toBeLessThan(60);

  const finger = await open("./settings.preview.tsx", { platform: "linux", width: 600, height: 800 });
  await finger.waitFor("label:Appearance");
  await finger.touch(touched("label:Appearance"));
  await finger.waitUntil(() => (finger.layout("label:Appearance >> nth=0")?.width ?? 0) > 150);
});

test("the Harnesses page offers the stale-conversation suggestion, on by default at 200k tokens, and keeps what is chosen", async () => {
  const app = await open(preview, { platform: "linux", width: 1100, height: 760 });
  const saved = () => JSON.parse(app.storage().preferences ?? "{}").staleCache;
  await app.press("label:Harnesses");
  await app.waitFor("text:Suggest compacting a stale conversation");
  expect(app.shows("text:200k tokens")).toBe(true);
  await app.press("label:Only above");
  await app.press("role:option[400k tokens]");
  await app.waitUntil(() => saved()?.tokens === 400_000);
  await app.press("label:Suggest compacting a stale conversation");
  await app.waitUntil(() => saved()?.suggest === false);
  // Off, its threshold has no meaning and is not offered.
  expect(app.shows("label:Only above")).toBe(false);
});
