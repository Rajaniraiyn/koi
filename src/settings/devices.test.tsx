import { expect, open, test } from "nsh/test";
import { desktop, phone } from "../forms";

// Delegation is set per paired Koi on the device whose agents delegate: off until turned on, then capped.
const preview = "./devices.preview.tsx";
const studio = "label:Let agents delegate to Studio";

test("only paired Koi machines offer delegation, off by default", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor(studio);
  expect(app.shows("label:Let agents delegate to Mini")).toBe(true);
  for (const name of ["This Mac", "Old", "box"]) expect(app.shows(`label:Let agents delegate to ${name}`)).toBe(false);
  expect(app.shows("label:Access limit on Studio")).toBe(false);
  expect(app.shows("text:Policy: {}")).toBe(true);
  // This machine has no switch: delegation here is always on, and the row says so.
  expect(app.shows("text:Agents can always delegate here, never beyond the access of the session that asks.")).toBe(true);
});

test("turning delegation on keeps a cap that the picker changes, and turning it off forgets it", async () => {
  const app = await open(preview, desktop.linux);
  await app.press(studio);
  await app.waitFor("label:Access limit on Studio");
  expect(app.shows(`text:Policy: {"Studio":"approval-required"}`)).toBe(true);
  expect(app.shows("text:The most a delegated task may do there. Never more than the delegating session itself.")).toBe(true);
  expect(app.shows("label:Access limit on Mini")).toBe(false);
  await app.press("label:Access limit on Studio");
  await app.press("role:option[Read only]");
  await app.waitFor(`text:Policy: {"Studio":"read-only"}`);
  await app.press(studio);
  await app.waitFor("label:Access limit on Studio", { state: "gone" });
  expect(app.shows("text:Policy: {}")).toBe(true);
});

test("the keyboard reaches the switch after the machine's own button, and turns it on", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor(studio);
  // This machine's Copy-on-write switch, its automatic-removal switch, the checkouts list's Refresh, then Studio's Forget, then its switch.
  for (let stop = 0; stop < 5; stop++) await app.keyboard.press("tab");
  await app.keyboard.press("space");
  await app.waitFor("label:Access limit on Studio");
});

// An iPhone draws the system's switch (`conventions.systemControls`, nothing headless); a touch laptop draws Koi's, which
// takes presses a full target's height round it (its hit slop, not laid out), and the cap's picker is a full target.
test("under a finger the cap's picker is a full target", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor(studio);
  // A tap puts touch in use.
  await app.touch([{ id: 1, actions: [{ type: "down", target: "text:Machines" }, { type: "up" }] }]);
  await app.press(studio);
  await app.waitFor("label:Access limit on Studio");
  expect(app.layout("label:Access limit on Studio")?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test("a device that runs no agents has no delegation to set", async () => {
  const app = await open(preview, { ...phone.ios, host: { params: { agentless: true } } });
  await app.waitFor("text:Studio");
  expect(app.shows("text:Let agents delegate to this machine")).toBe(false);
  expect(app.shows("text:Agents can always delegate here, never beyond the access of the session that asks.")).toBe(false);
});

test("Copy-on-write checkouts is a switch for this machine, off by default, labelled, and a tap turns it on", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor("label:Copy-on-write checkouts");
  expect(app.shows("text:Saves disk on supported filesystems. Can be slower on large repositories.")).toBe(true);
  expect(app.shows("text:Clone checkouts: off")).toBe(true);
  await app.press("label:Copy-on-write checkouts");
  await app.waitFor("text:Clone checkouts: on");
  await app.press("label:Copy-on-write checkouts");
  await app.waitFor("text:Clone checkouts: off");
  // With a finger in use it still works (the shared switch, `ui/switch.tsx`, whose target size `ui/sizing.test.tsx` covers).
  await app.touch([{ id: 1, actions: [{ type: "down", target: "text:Machines" }, { type: "up" }] }]);
  await app.press("label:Copy-on-write checkouts");
  await app.waitFor("text:Clone checkouts: on");
});

// A machine's actions stand at its row's end in a wide page and under its name on a phone (`ActionRow`), so the name and
// where it is read whole beside no column of buttons.
for (const [name, form, under] of [["desktop", desktop.linux, false], ["phone", phone.ios, true]] as const) {
  test(`on a ${name} a machine's Forget sits ${under ? "under" : "beside"} its name, whole`, async () => {
    const app = await open(preview, form);
    await app.waitFor("label:Forget Studio");
    const title = app.layout("text:Studio");
    const forget = app.layout("label:Forget Studio");
    if (!title || !forget) throw new Error("no layout for Studio's row");
    expect(forget.clipped).toBe(false);
    expect(forget.x + forget.width).toBeLessThanOrEqual(form.width);
    if (under) expect(forget.y).toBeGreaterThanOrEqual(title.y + title.height);
    else expect(forget.y).toBeLessThan(title.y + title.height);
  });
}
