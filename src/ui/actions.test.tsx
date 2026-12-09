import { expect, open, test, type TouchPointer } from "nsh/test";

// The form follows the gesture, the window and the OS's conventions, never the device (`ui/surface.ts`): a hand on the
// glass gets the sheet only in a compact width, so a touch laptop's or a tablet's long press gets the drawn menu at the
// finger and a phone's the sheet; the keyboard always anchors; macOS's right click is the system's menu.
const linux = { platform: "linux", width: 900, height: 700 } as const;
const sheet = "label:Fix the build";

test("a long press with a finger opens the item's actions as the app's sheet: a heading, quick actions, then the groups", async () => {
  const app = await open("./actions.preview.tsx", { platform: "android" });
  await app.longPress("label:Session row");
  await app.waitFor(`${sheet} >> text:Rename`);
  expect(app.shows(`${sheet} >> role:button[Pin]`)).toBe(true);
  expect(app.shows(`${sheet} >> text:Delete`)).toBe(true);
  // Not the system's popup menu.
  expect(app.menu()).toBeNull();
  await app.press(`${sheet} >> role:button[Delete]`);
  await app.waitFor(sheet, { state: "gone" });
  await app.waitFor("text:Chose: delete");
});

test("the item's sheet drags down to dismiss, and a hardware Escape closes it", async () => {
  const app = await open("./actions.preview.tsx", { platform: "android" });
  await app.longPress("label:Session row");
  await app.waitFor(`${sheet} >> text:Rename`);
  await app.drag("label:Fix the build sheet height", { x: 0, y: 600 });
  await app.waitFor(sheet, { state: "gone" });
  await app.longPress("label:Session row");
  await app.waitFor(`${sheet} >> text:Rename`);
  await app.keyboard.press("escape");
  await app.waitFor(sheet, { state: "gone" });
  expect(app.shows("text:Chose: none")).toBe(true);
});

test("on Linux a right click with a mouse opens the drawn menu at the pointer, quick actions first; a touch laptop's long press gets the same menu", async () => {
  const app = await open("./actions.preview.tsx", linux);
  await app.rightClick("label:Session row");
  await app.waitFor("role:menuitem[Rename]");
  expect(app.menu()).toBeNull();
  expect(app.shows(sheet)).toBe(false);
  expect(app.shows("role:menuitem[Pin]")).toBe(true);
  // Its shortcut shows at the end of its row.
  expect(app.shows("text:Ctrl+C")).toBe(true);
  await app.press("role:menuitem[Rename]");
  await app.waitFor("text:Chose: rename");
  await app.waitFor("role:menuitem[Rename]", { state: "gone" });
  // A touch screen on the same laptop: a wide room, so the drawn menu at the finger, never the sheet.
  await app.longPress("label:Session row");
  await app.waitFor("role:menuitem[Rename]");
  expect(app.shows(sheet)).toBe(false);
});

test("a narrow desktop window: a touch screen's long press there gets the sheet, as a phone's does", async () => {
  const app = await open("./actions.preview.tsx", { platform: "linux", width: 390, height: 700 });
  await app.longPress("label:Session row");
  await app.waitFor(`${sheet} >> text:Rename`);
  expect(app.menu()).toBeNull();
});

for (const platform of ["macos", "windows"] as const) {
  test(`${platform} opens only the system context menu on right click`, async () => {
    const app = await open("./actions.preview.tsx", { platform, width: 900, height: 700 });
    await app.rightClick("label:Session row");
    expect(app.menu()?.map((entry) => entry.label).filter(Boolean)).toEqual(["Pin", "Copy", "Share", "Rename", "Delete"]);
    expect(app.shows("role:menuitem[Share]")).toBe(false);
    await app.chooseMenuItem("Share");
    await app.waitFor("text:Chose: share");
    expect(app.menu()).toBeNull();
    expect(app.shows("role:menuitem[Share]")).toBe(false);
  });
}

test("a menu button gives a mouse the anchored menu and a phone's finger the sheet", async () => {
  const app = await open("./actions.preview.tsx", linux);
  // Headless presses are a finger's: the keyboard opens it with the mouse still the pointer in use.
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor("role:menuitem[Rename]");
  await app.press("role:menuitem[Copy]");
  await app.waitFor("text:Chose: copy");
  const phone = await open("./actions.preview.tsx", { platform: "android" });
  await phone.press("role:button[More]");
  await phone.waitFor("label:More >> text:Rename");
  await phone.press("label:More >> role:button[Share]");
  await phone.waitFor("text:Chose: share");
});

test("a short picker takes the model picker's surface: anchored by a wide room, a sheet with a grabber for a finger in a compact one; iOS's is the system's", async () => {
  const app = await open("./actions.preview.tsx", linux);
  await app.press("label:Mode: ask");
  await app.waitFor("role:menuitemradio[Accept edits]");
  // The chosen row is filled, not ticked; screen readers still hear it checked.
  expect(app.accessibility("role:menuitemradio[Ask first]")?.checked).toBe("true");
  expect(app.shows("label:Mode >> text:Mode")).toBe(true);
  expect(app.shows("text:Edits files without asking.")).toBe(true);
  expect(app.shows("text:Risky")).toBe(true);
  // Anchored under its trigger.
  const trigger = app.layout("label:Mode: ask");
  const menu = app.layout("label:Mode");
  expect(Boolean(trigger && menu && menu.y >= trigger.y + trigger.height)).toBe(true);
  await app.press("role:menuitemradio[Accept edits]");
  await app.waitFor("label:Mode: auto");
  await app.waitFor("role:menuitemradio[Accept edits]", { state: "gone" });

  const phone = await open("./actions.preview.tsx", { platform: "android" });
  await phone.press("label:Mode: ask");
  await phone.waitFor("label:Mode >> role:menuitemradio[Accept edits]");
  // The sheet: a grabber to drag it by, no close button.
  expect(phone.shows("label:Mode sheet height")).toBe(true);
  expect(phone.shows("label:Mode >> role:button[Close]")).toBe(false);
  await phone.drag("label:Mode sheet height", { x: 0, y: 600 });
  await phone.waitFor("label:Mode >> role:menuitemradio[Accept edits]", { state: "gone" });
  await phone.press("label:Mode: ask");
  await phone.press("label:Mode >> role:menuitemradio[Accept edits]");
  await phone.waitFor("label:Mode: auto");

  const ios = await open("./actions.preview.tsx", { platform: "ios" });
  // The system's button covers the trigger (it cannot be opened headless): no drawn menu is there.
  await ios.waitFor("label:Mode: ask");
  expect(ios.shows("role:menuitemradio[Accept edits]")).toBe(false);
});

// The axes, one at a time: the sheet is a finger's in a compact room, and nothing else's.
const finger = (target: string): TouchPointer[] => [{ id: 1, actions: [{ type: "down", target }, { type: "up" }] }];

test("a touch laptop: after a finger's tap the picker and the menu button still anchor (a wide room), the picker's rows lose the hover", async () => {
  const app = await open("./actions.preview.tsx", { platform: "linux", width: 1280, height: 800 });
  await app.touch(finger("text:Fix the build"));
  await app.waitFor("text:pointer touch");
  await app.press("label:Mode: ask");
  await app.waitFor("role:menuitemradio[Accept edits]");
  expect(app.shows("label:Mode sheet height")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("role:menuitemradio[Accept edits]", { state: "gone" });
  await app.press("role:button[More]");
  await app.waitFor("role:menuitem[Rename]");
  expect(app.shows("label:More sheet height")).toBe(false);
});

test("a landscape phone: a finger's short picker is a popover beside it, a long one the sheet at the whole height", async () => {
  const app = await open("./actions.preview.tsx", { platform: "android", width: 844, height: 390 });
  await app.press("label:Mode: ask");
  await app.waitFor("role:menuitemradio[Accept edits]");
  expect(app.shows("label:Mode sheet height")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("role:menuitemradio[Accept edits]", { state: "gone" });
  await app.press("label:Size: s1");
  await app.waitFor("label:Size sheet height");
  await app.waitFor("label:Size >> role:menuitemradio[Size 9]");
});

test("a phone with a hardware keyboard: what a key opens anchors, what a finger opens is the sheet", async () => {
  const app = await open("./actions.preview.tsx", { platform: "android", width: 390, height: 844 });
  // Its shortcut, as the composer's model picker has one.
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("role:menuitemradio[high]");
  expect(app.shows("label:Effort sheet height")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("role:menuitemradio[high]", { state: "gone" });
  await app.press("label:Effort: medium");
  await app.waitFor("label:Effort sheet height");
});

test("a select follows the same rule, never the OS: a tablet's finger gets the popover, a phone's the sheet", async () => {
  const tablet = await open("./actions.preview.tsx", { platform: "ios", width: 1024, height: 768 });
  await tablet.press("label:Theme: system");
  await tablet.waitFor("role:menuitemradio[Dark]");
  expect(tablet.shows("label:Theme sheet height")).toBe(false);
  await tablet.press("role:menuitemradio[Dark]");
  await tablet.waitFor("label:Theme: dark");
  const phone = await open("./actions.preview.tsx", { platform: "android", width: 390, height: 844 });
  await phone.press("label:Theme: system");
  await phone.waitFor("label:Theme sheet height");
  await phone.press("label:Theme >> role:menuitemradio[Light]");
  await phone.waitFor("label:Theme: light");
});

test("a phone with a mouse: the surfaces anchor, the compact room alone does not make a sheet", async () => {
  const app = await open("./actions.preview.tsx", { platform: "android", width: 390, height: 844 });
  await app.waitFor("text:surface sheet");
  // A headless press is a finger's, so the probe reads the rule the surfaces open by.
  await app.press("label:Use a mouse");
  await app.waitFor("text:pointer mouse");
  await app.waitFor("text:surface anchored");
});

test("selection precedence: a chosen picker row keeps its fill under the pointer, an unchosen one takes the hover's", async () => {
  const app = await open("./actions.preview.tsx", linux);
  await app.press("label:Mode: ask");
  await app.waitFor("role:menuitemradio[Accept edits]");
  const chosen = "role:menuitemradio[Ask first]";
  const other = "role:menuitemradio[Accept edits]";
  const fill = (selector: string) => app.viewStyle(selector)?.backgroundColor ?? undefined;
  const selected = fill(chosen);
  expect(selected).toBeDefined();
  // The press was a finger's; a mouse that moves on the page after its echo brings the hover back.
  await app.wait(1000);
  await app.hover("text:Fix the build");
  await app.waitFor("text:pointer mouse");
  await app.hover(other);
  await app.waitUntil(() => fill(other) !== undefined);
  expect(fill(other)).not.toBe(selected);
  await app.hover(chosen);
  await app.waitUntil(() => fill(other) === undefined);
  expect(fill(chosen)).toBe(selected);
});

// Emil-pass: a trigger that owns an open surface stays pressed until it closes (nsh's guides), and the popover settles
// to its own look after growing out of the trigger (`popupMotion`), and leaves.
test("a menu's trigger stays filled while its menu is open, and lets go once it closes", async () => {
  const app = await open("./actions.preview.tsx", linux);
  const fill = () => app.viewStyle("role:button[More]")?.backgroundColor ?? undefined;
  await app.hover("text:Fix the build");
  expect(fill()).toBeUndefined();
  await app.press("role:button[More]");
  await app.waitFor("role:menuitem[Rename]");
  expect(fill()).toBeDefined();
  await app.keyboard.press("escape");
  await app.waitFor("role:menuitem[Rename]", { state: "gone" });
  await app.waitUntil(() => fill() === undefined);
});

test("the picker's popover settles fully opaque at its place, and goes", async () => {
  const app = await open("./actions.preview.tsx", linux);
  await app.press("label:Mode: ask");
  await app.waitFor("role:menuitemradio[Accept edits]");
  await app.wait(400);
  expect(app.viewStyle("role:menuitemradio[Accept edits]")?.effectiveOpacity).toBe(1);
  await app.keyboard.press("escape");
  await app.waitFor("role:menuitemradio[Accept edits]", { state: "gone" });
});
