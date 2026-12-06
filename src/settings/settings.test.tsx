import { expect, open, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { accents, palettes } from "./palettes";
import { themeOf, look } from "./preferences";

const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("Settings opens from the sidebar, switches the scheme and the accent, and closes", async () => {
  const app = await open("../../app.tsx", desktop);
  await app.press("label:Settings");
  await app.waitFor("text:New sessions");
  for (const page of ["General", "Appearance", "Keyboard", "Claude Code", "Codex", "Devices", "About"]) expect(app.shows(`label:${page}`)).toBe(true);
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
  const app = await open("../../app.tsx", desktop);
  await app.press("label:Settings");
  await app.waitFor("text:Send with");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  await app.press("label:Notify when a session finishes");
  await app.waitUntil(() => saved().notifyOn?.finished === false);
  await app.press("text:⌘↩");
  await app.waitUntil(() => saved().sendKey === "mod+enter");
  await app.press("label:Keyboard");
  await app.waitFor("text:Focus the composer");
});

test("a phone lists Settings' pages and pushes each over the list", async () => {
  const app = await open("../../app.tsx", { platform: "ios" });
  await app.press("label:Sessions >> nth=0");
  await app.press("label:Settings");
  // The drawer gone, the list of pages under its large title.
  await app.waitFor("text:No machines yet", { state: "gone" });
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  expect(app.shows("label:Keyboard")).toBe(false);
  await app.press("text:Back");
  await app.waitFor("label:Devices");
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
const prompt = "text:Why does the config test fail in CI?";

test("Appearance's palette, sizes, line height, code font and density apply at once, and are kept for the next launch", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("label:Preview");
  const saved = () => JSON.parse(app.storage().appearance ?? "{}");
  expect(app.spanStyle(prompt).fontSize).toBe(14);
  expect(Math.round(app.spanStyle(prompt).lineHeight ?? 0)).toBe(Math.round(14 * 1.625));
  await app.press("label:Slate");
  await app.waitUntil(() => saved().palette === "slate");
  expect(app.viewStyle("label:Preview")?.backgroundColor).toMatch(/^#fbfcfd/i);
  await app.press("label:Reply text size");
  await app.press("label:16 pt");
  await app.waitUntil(() => app.spanStyle(prompt).fontSize === 16);
  await app.press("label:Line height >> text:Compact");
  await app.waitUntil(() => saved().leading === "compact");
  expect(app.spanStyle(prompt).lineHeight).toBe(16 * 1.5);
  await app.press("label:Code font");
  await app.press("label:Menlo");
  await app.waitUntil(() => saved().codeFont === "Menlo");
  await app.press("label:Density >> text:Compact");
  await app.waitUntil(() => saved().density === "compact");
  // The next launch starts with them.
  const again = await open(preview, { ...desktop, storage: app.storage() });
  await again.waitUntil(() => again.spanStyle(prompt).fontSize === 16);
  expect(again.viewStyle("label:Preview")?.backgroundColor).toMatch(/^#fbfcfd/i);
  // Reset gives back Koi's own.
  await again.press("label:Reset appearance");
  await again.waitUntil(() => again.spanStyle(prompt).fontSize === 14);
  expect(JSON.parse(again.storage().appearance ?? "{}")).toMatchObject({ palette: "koi", density: "comfortable", codeFont: "" });
});

test("what the conversation and the sidebar show is kept with the preferences", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("text:Conversation");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  await app.press("label:Show tool calls opened");
  await app.waitUntil(() => saved().expandTools === true);
  await app.press("label:Show reasoning");
  await app.waitUntil(() => saved().showReasoning === false);
  await app.press("label:Wrap long lines");
  await app.waitUntil(() => saved().wrapLines === true);
  await app.press("label:Diff layout >> text:Split");
  await app.waitUntil(() => saved().diffLayout === "split");
  await app.press("label:Session times >> text:Off");
  await app.waitUntil(() => saved().times === "off");
});

test("each platform offers only what it can honour", async () => {
  // Linux's monospace font is the desktop's: no code font; a pointer's density and width.
  const linux = await open(preview, { platform: "linux", width: 1100, height: 760 });
  await linux.waitFor("text:Density");
  expect(linux.shows("label:Code font")).toBe(false);
  // A phone keeps its touch targets and its one column: no density, pane, width or diff layout, but its corners; iOS's code fonts are there.
  const ios = await open(preview, { platform: "ios" });
  await ios.press("label:Appearance");
  await ios.waitFor("label:Code font");
  expect(ios.shows("text:Density")).toBe(false);
  expect(ios.shows("label:Corners")).toBe(true);
  expect(ios.shows("label:Main pane") || ios.shows("label:Conversation width")).toBe(false);
  expect(ios.shows("label:Diff layout")).toBe(false);
  const android = await open(preview, { platform: "android" });
  await android.press("label:Appearance");
  await android.waitFor("label:Reply text size");
  expect(android.shows("label:Code font")).toBe(false);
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
  const app = await open(preview, { ...desktop, storage });
  await app.waitFor("label:Preview");
  await app.waitUntil(() => app.spanStyle(prompt).fontSize === 14);
  // Kept again on the first change, the unfit fields as their defaults.
  await app.press("label:Light");
  await app.waitUntil(() => JSON.parse(app.storage().appearance ?? "{}").scheme === "light");
  expect(JSON.parse(app.storage().appearance ?? "{}")).toMatchObject({ palette: "koi", proseSize: 14, accent: "blue" });
  await app.press("label:Wrap long lines");
  await app.waitUntil(() => JSON.parse(app.storage().preferences ?? "{}").wrapLines === true);
  expect(JSON.parse(app.storage().preferences ?? "{}")).toMatchObject({ sendKey: "mod+enter", followUp: "steer", notifyOn: { finished: false, approval: true }, times: "off" });
});
