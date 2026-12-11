import { expect, open, test } from "nsh/test";
import { desktop, phone } from "../forms";

const nsh = "Why does the list recycle rows twice?";
const long = "Make the sidebar list every unsent prompt under its workspace";
const own = "Also fold the rows of a closed workspace into one line";

type App = Awaited<ReturnType<typeof open>>;
/** macOS's right click is the system's menu; the others' is the app's drawn one. */
const choose = (app: App, item: string) => (app.menu() ? app.chooseMenuItem(item) : app.press(`role:menuitem[${item}]`));
const ready = (app: App) => app.waitFor(`label:Draft: ${nsh}`);

for (const size of Object.values(desktop)) {
  test(`${size.platform}: drafts list under their workspace; a session's own draft marks its line instead of adding one`, async () => {
    const app = await open("./drafts.preview.tsx", size);
    await ready(app);
    // Two in "koi" (a long one cut to a line, and files alone), one in "nsh": a draft's first line only.
    expect(app.count("text:Draft")).toBe(3);
    expect(app.shows("label:Draft: 1 attachment")).toBe(true);
    expect(app.shows("text:Second line stays out of the row")).toBe(false);
    // The session with a draft of its own is one line, not two.
    expect(app.count("text:Sidebar rows and grouping")).toBe(1);
    expect(app.shows(`label:Draft: ${own}`)).toBe(false);
  });

  test(`${size.platform}: choosing a draft opens the composer with its text; typing in another chat then leaves a draft row; discarding removes it`, async () => {
    const app = await open("./drafts.preview.tsx", size);
    await ready(app);
    await app.press(`label:Draft: ${nsh}`);
    await app.waitFor("label:Prompt");
    await app.waitUntil(() => (app.value("label:Prompt") ?? "").startsWith(nsh));
    // Both lines are back in the composer.
    expect(app.value("label:Prompt") ?? "").toContain("Second line stays out of the row");
    // The open draft is the selected line.
    expect(app.accessibility(`label:Draft: ${nsh}`)?.selected).toBe(true);
    // A new conversation with typed text: leaving it for a session keeps it as a draft of its own.
    await app.press("role:button[New session in koi]");
    await app.waitUntil(() => app.value("label:Prompt") === "");
    await app.type("label:Prompt", "Second idea for later");
    await app.waitFor("label:Draft: Second idea for later");
    await app.press("text:Composer pill at rest");
    await app.waitUntil(() => app.value("label:Prompt") === "");
    expect(app.shows("label:Draft: Second idea for later")).toBe(true);
    // Back to it: the text is restored.
    await app.press("label:Draft: Second idea for later");
    await app.waitUntil(() => app.value("label:Prompt") === "Second idea for later");
    // Discard from the line's menu: a short draft goes without asking.
    let asked = false;
    app.onDialog(() => ((asked = true), "Discard"));
    await app.hover("label:Draft: Second idea for later");
    await app.rightClick("label:Draft: Second idea for later");
    await choose(app, "Discard draft");
    await app.waitFor("label:Draft: Second idea for later", { state: "gone" });
    expect(asked).toBe(false);
    expect(app.value("label:Prompt")).toBe("");
    // A draft with files asks first.
    await app.hover("label:Draft: 1 attachment");
    await app.rightClick("label:Draft: 1 attachment");
    await choose(app, "Discard draft");
    await app.waitFor("label:Draft: 1 attachment", { state: "gone" });
    expect(asked).toBe(true);
  });

  test(`${size.platform}: sending a draft hands its line over to the session's`, async () => {
    const app = await open("./drafts.preview.tsx", size);
    await ready(app);
    await app.press(`label:Draft: ${nsh}`);
    await app.waitUntil(() => (app.value("label:Prompt") ?? "").startsWith(nsh));
    await app.press("role:button[Send]");
    await app.waitFor(`label:Draft: ${nsh}`, { state: "gone" });
    // The session the prompt made is listed in the same workspace, where the draft was.
    await app.waitFor(`text:${nsh}`);
    expect(app.shows(`label:Draft: ${nsh}`)).toBe(false);
  });
}

test("a pointer discards a draft with the chip its hover shows", async () => {
  const app = await open("./drafts.preview.tsx", desktop.linux);
  await ready(app);
  await app.hover(`label:Draft: ${nsh}`);
  // The chip on the hovered line's own height.
  const line = app.layout(`label:Draft: ${nsh}`);
  const chips = Array.from({ length: app.count("role:button[Discard draft]") }, (_, index) => `role:button[Discard draft] >> nth=${index}`);
  // Drawn for the hovered line only: no chip waits in the lines of a long list.
  expect(chips.length).toBe(1);
  const within = (each: string) => {
    const frame = app.layout(each);
    return !!frame && !!line && frame.y >= line.y - 1 && frame.y + frame.height <= line.y + line.height + 1;
  };
  const chip = chips.find(within);
  if (!chip) throw new Error("no chip beside the line");
  await app.press(chip);
  await app.waitFor(`label:Draft: ${nsh}`, { state: "gone" });
});

for (const size of Object.values(phone)) {
  test(`${size.platform}: a finger has no chip: a long press opens the line's sheet, and Discard removes it`, async () => {
    const app = await open("./drafts.preview.tsx", size);
    await ready(app);
    expect(app.shows("role:button[Discard draft]")).toBe(false);
    await app.longPress(`label:Draft: ${nsh}`);
    await app.waitFor("text:Open draft");
    await app.press("text:Discard draft");
    await app.waitFor(`label:Draft: ${nsh}`, { state: "gone" });
  });

  test(`${size.platform}: a draft's line is a finger's height and its text stays inside the width`, async () => {
    const app = await open("./drafts.preview.tsx", size);
    await ready(app);
    const row = app.layout(`label:Draft: ${nsh}`);
    expect(row?.height).toBeGreaterThanOrEqual(44);
    expect((row?.x ?? 0) + (row?.width ?? 0)).toBeLessThanOrEqual(size.width);
  });
}
