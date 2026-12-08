import { type App, expect, open, test } from "nsh/test";

test("reasoning effort lives in the model picker and keeps typing in the compose field after closing", async () => {
  const app = await open("./composer.preview.tsx", { platform: "linux", width: 1000, height: 1000 });
  await app.press("label:Mentions >> label:Prompt");
  await app.press("label:Mentions >> role:button[Model]");
  await app.waitFor("id:model-effort");
  const rail = app.layout("role:button[Codex]")!;
  const model = app.layout("role:option[Opus 4.7]")!;
  const slider = app.layout("id:model-effort")!;
  expect(slider.x).toBeGreaterThan(rail.x + rail.width);
  expect(slider.width).toBeLessThanOrEqual(256);
  expect(Math.abs(slider.x + slider.width / 2 - (model.x + model.width / 2))).toBeLessThan(2);
  await app.press("role:button[Codex]");
  await app.waitFor("id:model-effort", { state: "gone" });
  await app.press("role:button[Claude Code]");
  await chooseHighestEffort(app);
  await app.waitFor("label:Models >> text:High");
  await app.keyboard.press("escape");
  await app.waitFor("label:Models", { state: "gone" });
  await app.keyboard.press("x");
  await app.waitFor("text:Draft: x");
});

async function chooseHighestEffort(app: App) {
  const thumb = "label:Models >> label:Reasoning effort: Harness default";
  const track = "label:Models >> id:model-effort";
  await app.waitFor(thumb);
  await app.drag(thumb, { x: app.layout(track)!.width - 32, y: 0 });
}

test("the phone model sheet snaps to and saves each model's advertised effort choices", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android" });
  await app.press("label:Prompt >> nth=0");
  await app.press("role:button[Model]");
  const slider = "label:Models >> id:model-effort >> role:adjustable";
  await chooseHighestEffort(app);
  await app.waitFor("label:Models >> text:High");
  await app.keyboard.press("escape");
  await app.waitFor("label:Models", { state: "gone" });
  await inUse(app);
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> text:High");
  await app.press("label:Models >> role:menuitemradio[Sonnet 5.5]");
  await app.waitFor("role:button[Model] >> text:Sonnet 5.5");
  await inUse(app);
  await app.press("role:button[Model]");
  await chooseHighestEffort(app);
  await app.waitFor("label:Models >> text:Low");
  await app.press("label:Models >> role:button[Older Claude Code models]");
  await app.press("label:Models >> role:menuitemradio[Opus 4.7]");
  await app.waitFor("role:button[Model] >> text:Opus 4.7");
  await inUse(app);
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> text:Select model");
  expect(app.shows(slider)).toBe(false);
});

test("a runtime boolean option stays a switch inside the composer picker", async () => {
  const app = await open("./composer.preview.tsx", { platform: "linux", width: 1000, height: 1000 });
  const toggle = "label:Include logs >> role:switch[Include logs]";
  await app.press("label:Mentions >> role:button[Include logs]");
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitUntil(() => app.accessibility(toggle)?.checked === "true");
  expect(app.shows("role:menuitemradio[On]")).toBe(false);
});

test("advertised runtime mode and model effort use dedicated composer controls with native values", async () => {
  const app = await open("./composer.preview.tsx", { platform: "linux", width: 840, height: 680, host: { params: { advertisedControls: true } } });
  await app.press("label:Mode: Build");
  await app.press("role:menuitemradio[Plan]");
  await app.waitFor("label:Mode: Plan");
  expect(app.shows("label:Harness controls")).toBe(false);
  await app.press("role:button[Model]");
  await app.waitFor("role:option[Example One]");
  await app.waitFor("label:Models >> text:Runtime Models");
  const thumb = "label:Models >> label:Thinking: Default";
  await app.waitFor(thumb);
  await app.drag(thumb, { x: app.layout("id:model-effort")!.width - 32, y: 0 });
  await app.waitFor("label:Models >> label:Thinking: Extended");
});

test("an ACP agent's own modes are the permission picker, each with what it says, and its mode option is not drawn twice", async () => {
  const app = await open("./composer.preview.tsx", { platform: "linux", width: 840, height: 680, host: { params: { advertisedControls: true, nativePermission: true } } });
  expect(app.shows("label:Mode: Build")).toBe(false);
  await app.press("label:Permission mode: Build");
  await app.waitFor("role:menuitemradio[Plan]");
  expect(app.shows("text:Read-only agent for planning.")).toBe(true);
  await app.press("role:menuitemradio[Plan]");
  await app.waitFor("label:Permission mode: Plan");
  expect(app.shows("label:Mode: Plan")).toBe(false);
});

/** In a compact room the composer rests as a pill without its chips: focusing its text grows it into the card. */
const inUse = (app: App, scope = "") => app.press(`${scope}label:Prompt >> nth=0`);

// The model picker decides by room and input: a finger in a compact room gets the sheet sectioned by agent; a pointer,
// a keyboard or room gets the T3 Code-style popover (an agent rail beside a searchable list), sized to the window.
// The permission mode is a short one (a `Picker`) on the same surface. Either sheet has a grabber and no close button.

test("on Android pressing the model chip opens the sheet of the agent's models, in a session and in a bare composer", async () => {
  for (const entry of ["../conversation/session.preview.tsx", "./composer.preview.tsx"]) {
    const app = await open(entry, { platform: "android" });
    await inUse(app);
    await app.waitFor("role:button[Model] >> nth=0");
    await app.press("role:button[Model] >> nth=0");
    await app.waitFor("label:Models >> text:Select model");
    await app.waitFor("label:Models >> role:menuitemradio[Sonnet 5.5]");
    // A finger has no search field to cover with its keyboard.
    expect(app.shows("label:Search models")).toBe(false);
  }
});

test("the model sheet switches between harnesses and shows only the selected harness's models", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android" });
  await inUse(app);
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> role:header[Claude Code]");
  expect(app.shows("label:Models >> text:GPT-6.2-Sol")).toBe(false);
  await app.press("label:Models >> role:button[Codex]");
  await app.waitFor("label:Models >> text:GPT-6.2-Sol");
  expect(app.shows("label:Models >> role:header[Claude Code]")).toBe(false);
  await app.press("label:Models >> role:button[Claude Code]");
  await app.waitFor("label:Models >> role:header[Claude Code]");
  expect(app.shows("label:Models >> text:Opus 4.7")).toBe(false);
  await app.press("label:Models >> role:button[Older Claude Code models]");
  await app.waitFor("label:Models >> text:Opus 4.7");
  await app.press("label:Models >> role:button[Hide older Claude Code models]");
  await app.waitFor("label:Models >> text:Opus 4.7", { state: "gone" });
  // No close button and no tick: the chosen row is filled, and checked for screen readers.
  expect(app.shows("label:Models >> role:button[Close]")).toBe(false);
  expect(app.accessibility("label:Models >> role:menuitemradio[Opus 5.5]")?.checked).toBe("true");
  await app.press("label:Models >> role:menuitemradio[Sonnet 5.5]");
  await app.waitFor("label:Models", { state: "gone" });
  await app.waitFor("role:button[Model] >> text:Sonnet 5.5");
});

test("a finger favorites a model with a long press on its row; it then shows under Favorites", async () => {
  const app = await open("./composer.preview.tsx", { platform: "android" });
  await inUse(app, "label:Narrow >> ");
  await app.press("label:Narrow >> role:button[Model]");
  await app.waitFor("label:Models >> role:menuitemradio[Sonnet 5.5]");
  // A finger has no star to aim at.
  expect(app.shows("label:Add Sonnet 5.5 to favorites")).toBe(false);
  await app.longPress("label:Models >> role:menuitemradio[Sonnet 5.5]");
  await app.waitFor("label:Models >> role:header[Favorites]");
  expect(app.count("label:Models >> role:menuitemradio[Sonnet 5.5]")).toBe(2);
});

test("on a phone the permission mode is the model's sheet: each mode's name and what it allows, the risky one tagged, and the model chip keeps its model", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android" });
  await inUse(app);
  await app.press("label:Permission mode: Default");
  await app.waitFor("label:Permission mode >> role:menuitemradio[Bypass permissions]");
  expect(app.shows("label:Permission mode sheet height")).toBe(true);
  expect(app.accessibility("label:Permission mode >> role:menuitemradio[Default]")?.checked).toBe("true");
  expect(app.shows("text:Bypasses all permission checks.")).toBe(true);
  expect(app.shows("text:Risky")).toBe(true);
  await app.press("label:Permission mode >> role:menuitemradio[Plan]");
  await app.waitFor("label:Permission mode: Plan");
  // The model chip kept its model through the change, never falling back to loading.
  expect(app.shows("label:Loading models")).toBe(false);
  expect(app.shows("role:button[Model] >> text:Opus 5.5")).toBe(true);
  await app.press("label:Permission mode: Plan");
  await app.press("label:Permission mode >> role:menuitemradio[Default]");
  await app.waitFor("label:Permission mode: Default");
  expect(app.shows("label:Loading models")).toBe(false);
});

test("with a pointer in a wide room the permission mode is an anchored popover, titled like the model's", async () => {
  const app = await open("./composer.preview.tsx", { platform: "linux", width: 900, height: 700 });
  await app.hover("label:Wide >> label:Permission mode: Default");
  await app.press("label:Wide >> label:Permission mode: Default");
  await app.waitFor("label:Permission mode >> role:menuitemradio[Plan]");
  expect(app.shows("label:Permission mode >> text:Permission mode")).toBe(true);
  expect(app.shows("label:Permission mode sheet height")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("label:Permission mode >> role:menuitemradio[Plan]", { state: "gone" });
});

test("on iOS the permission picker is the system's menu; the layered model picker is the app's sheet", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "ios" });
  await app.waitFor("label:Prompt");
  await inUse(app);
  expect(app.shows("label:Permission mode: Default")).toBe(true);
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> text:Select model");
});

test("with a keyboard in a wide window the model picker is the popover: an agent rail, a search, dense rows, the chosen one filled", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "linux", width: 1000, height: 700 });
  await app.waitFor("role:button[Model]");
  await app.keyboard.press("mod+shift+m");
  await app.waitFor("role:option[Sonnet 5.5]");
  expect(app.shows("label:Search models")).toBe(true);
  expect(app.shows("role:button[Codex]")).toBe(true);
  expect(app.shows("label:Models sheet height")).toBe(false);
  expect(app.accessibility("role:option[Opus 5.5]")?.checked).toBe("true");
});

test("in a short, narrow window the model popover shrinks to fit inside it, its list scrolling", async () => {
  for (const size of [{ width: 420, height: 360 }, { width: 1000, height: 300 }]) {
    const app = await open("../conversation/session.preview.tsx", { platform: "linux", ...size });
    // A compact room's composer rests as a pill: focusing its text grows it into the card with its chips. Then the
    // mouse is the input in use again.
    await app.press("label:Prompt >> nth=0");
    await app.waitFor("role:button[Model]");
    await app.hover("role:button[Model]");
    await app.keyboard.press("mod+shift+m");
    await app.waitFor("role:option[Sonnet 5.5]");
    const list = app.layout("label:Models >> nth=0");
    expect(Boolean(list && list.y >= 0 && list.x >= 0 && list.y + list.height <= size.height && list.x + list.width <= size.width)).toBe(true);
  }
});

test("on the desktops the model picker's trigger names the model and Mod+Shift+M in its tooltip", async () => {
  const app = await open("./composer.preview.tsx", { platform: "macos", width: 760, height: 700 });
  await app.hover("label:Wide >> role:button[Model]");
  await app.waitFor("text:Model: Opus 4.7");
  await app.waitFor("text:⇧⌘M");
});

test("on a phone the model sheet is the topmost layer: a hardware Escape or a drag down closes it, and an approval under it still waits", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android" });
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> text:Sonnet 5.5");
  await app.keyboard.press("escape");
  await app.waitFor("label:Models", { state: "gone" });
  expect(app.shows("role:button[Allow]")).toBe(true);
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> text:Sonnet 5.5");
  // No close button: the grabber drags it away.
  expect(app.shows("label:Models >> role:button[Close]")).toBe(false);
  await app.drag("label:Models sheet height", { x: 0, y: 600 });
  await app.waitFor("label:Models", { state: "gone" });
  expect(app.shows("role:button[Allow]")).toBe(true);
});

test("on a phone a sheet opened from a new session's empty composer stays open when the text loses the focus under it", async () => {
  const app = await open("../app/app.preview.tsx", { platform: "android", width: 390, height: 844 });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await inUse(app);
  await app.press("label:Permission mode: Default");
  await app.waitFor("label:Permission mode sheet height");
  // Android leaves the focus in the text under the sheet as it opens (Mod+L puts it there), and the text loses it long
  // after the press that opened the sheet, when something in the sheet takes it (a finger landing on the sheet; here
  // Down, which moves the focus to a row). The composer is in use while its sheet is open: it stays the card, and the
  // sheet stays in it.
  await app.keyboard.press("mod+l");
  await app.wait(1000);
  await app.keyboard.press("down");
  await app.wait(500);
  expect(app.shows("label:Permission mode sheet height")).toBe(true);
  expect(app.shows("label:Permission mode >> role:menuitemradio[Plan]")).toBe(true);
  // A short drag on the grabber settles it back open; a long one closes it, and the composer is still the card.
  await app.drag("label:Permission mode sheet height", { x: 0, y: 30 });
  await app.wait(500);
  expect(app.shows("label:Permission mode sheet height")).toBe(true);
  await app.drag("label:Permission mode sheet height", { x: 0, y: 600 });
  await app.waitFor("label:Permission mode sheet height", { state: "gone" });
  expect(app.shows("label:Permission mode: Default")).toBe(true);
});
