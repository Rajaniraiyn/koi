import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { expect, open, test } from "nsh/test";

/** A 1×1 PNG. */
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const png = Uint8Array.from(atob(pngBase64), (char) => char.charCodeAt(0));

test("picked images wait above the prompt, go with it to the agent and show in its bubble", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  app.onPick(() => [{ name: "cat.png", type: "image/png", data: png }]);
  await app.press("role:button[Attach files]");
  await app.press("label:Photo library");
  await app.waitFor("role:button[Remove cat.png]");
  expect(app.picks()[0]).toMatchObject({ kind: "images", multiple: true, limit: 4, maxDimension: 1568 });
  // An image alone is a prompt.
  expect(app.enabled("role:button[Send]")).toBe(true);
  await app.press("role:button[Remove cat.png]");
  await app.waitFor("role:button[Remove cat.png]", { state: "gone" });
  await app.press("role:button[Attach files]");
  await app.press("label:Photo library");
  await app.type("label:Prompt", "what is this");
  await app.press("role:button[Send]");
  // The echo agent got the text and the image, as Claude Code's and Codex's adapters take them.
  await app.waitFor(`text:echo: [{"type":"text","text":"what is this"},{"type":"image","data":"${pngBase64}","mediaType":"image/png"}]`);
  await app.waitFor("label:cat.png");
  expect(app.shows("role:button[Remove cat.png]")).toBe(false);
});

test("the phone attachment sheet returns to an active prompt after choosing or cancelling", async () => {
  const app = await open("../conversation/session.preview.tsx", {
    platform: "android",
    width: 390,
    height: 844,
    modules: { "nsh-extra": { "Camera.available": () => true } },
  });
  const prompt = "label:Prompt";
  const attach = "role:button[Attach files]";
  const source = "role:button[Photo library]";
  await app.waitFor(prompt);
  await app.press(prompt);
  app.onPick(() => null);
  await app.press(attach);
  await app.waitFor(source);
  await app.keyboard.press("tab");
  await app.press(source);
  await app.waitUntil(() => app.picks().length === 1);
  await app.keyboard.press("x");
  await app.waitUntil(() => app.value(prompt) === "x");

  app.onPick(() => [{ name: "cat.png", type: "image/png", data: png }]);
  await app.keyboard.press("left");
  await app.press(attach);
  await app.press(source);
  await app.waitFor("role:button[Remove cat.png]");
  await app.keyboard.press("y");
  await app.waitUntil(() => app.value(prompt) === "yx");
});

test("the phone opens attachments after the model sheet without losing the draft", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android", width: 390, height: 844 });
  const prompt = "label:Prompt";
  const model = "role:button[Model]";
  await app.type(prompt, "Keep this");
  await app.press(model);
  await app.waitFor("label:Models sheet height");
  await app.drag("label:Models sheet height", { x: 0, y: 600 });
  await app.waitFor("label:Models sheet height", { state: "gone" });
  await app.press("role:button[Attach files]");
  await app.waitFor("role:button[Photo library]");
  expect(app.shows("label:Models sheet height")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("role:button[Photo library]", { state: "gone" });
  expect(app.value(prompt)).toBe("Keep this");
  await app.press(model);
  await app.waitFor("label:Models sheet height");
});

test("cancelling the photo picker from a collapsed phone composer keeps the editor unfocused", async () => {
  const app = await open("../conversation/session.preview.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    modules: { "nsh-extra": { "Camera.available": () => false } },
  });
  app.onPick(() => null);
  await app.press("role:button[Attach files]");
  await app.press("label:Photo library");
  await app.waitUntil(() => app.picks().length === 1);
  expect(app.shows("role:button[Model]")).toBe(false);
  await app.keyboard.press("x");
  expect(app.value("label:Prompt")).toBe("");
});

test("the desktop attachment menu picks a document and shows it in the sent prompt", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "linux", host: { params: { inMemory: true } } });
  app.onPick(() => [{ name: "notes.txt", type: "text/plain", data: new TextEncoder().encode("Meeting notes") }]);
  await app.press("role:button[Attach files]");
  await app.press("role:menuitem[Choose files…]");
  await app.waitFor("role:button[Remove notes.txt]");
  expect(app.picks()[0]).toMatchObject({ kind: "files", maxSize: 5_000_000 });
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Remove notes.txt]", { state: "gone" });
  await app.waitFor("text:notes.txt");
});

test("a pasted image is read by its bytes: one with no type still attaches", async () => {
  // Under the project's ignored build folder: what the test may write.
  const dir = new URL("../../.nsh/test/paste", import.meta.url).pathname;
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "screenshot"), png);
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  await app.paste("label:Prompt", { files: [join(dir, "screenshot")] });
  await app.waitFor("role:button[Remove screenshot]");
});

test("a sent image opens full screen from its bubble, and closes", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  app.onPick(() => [{ name: "cat.png", type: "image/png", data: png }]);
  await app.press("role:button[Attach files]");
  await app.press("label:Photo library");
  await app.press("role:button[Send]");
  await app.press("role:button[Open cat.png]");
  await app.waitFor("role:button[Close image]");
  await app.press("role:button[Close image]");
  await app.waitFor("role:button[Close image]", { state: "gone" });
});

test("dictation writes what is said after what was typed; while it listens Stop keeps the words and Send sends them at once", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  // Nothing typed: the mic in Send's slot, no Send.
  expect(app.shows("role:button[Dictate]")).toBe(true);
  expect(app.shows("role:button[Send]")).toBe(false);
  await app.type("label:Prompt", "Please");
  await app.waitFor("role:button[Send]");
  await app.press("role:button[Dictate]");
  await app.fake("nsh-extra/speech", "hear", ["fix the build"]);
  await app.waitFor("text:Please fix the build");
  // The words the recognizer may still revise read lighter than the settled text.
  expect(app.spanStyle("text:fix the build").color).not.toBe(app.spanStyle("text:Please").color);
  // Listening: Stop in the mic's place, Send in its slot.
  expect(app.shows("role:button[Dictate]")).toBe(false);
  expect(app.shows("role:button[Send]")).toBe(true);
  await app.press("role:button[Stop dictating]");
  await app.waitFor("role:button[Dictate]");
  expect(app.shows("role:button[Stop dictating]")).toBe(false);
  expect(app.value("label:Prompt")).toBe("Please fix the build");
  // Settled, the words take the text's ink.
  expect(app.spanStyle("text:fix the build").color).toBe(app.spanStyle("text:Please").color);
  // Dictating again adds to the text; Send stops listening and sends it all.
  await app.press("role:button[Dictate]");
  await app.fake("nsh-extra/speech", "hear", ["and the tests"]);
  await app.waitFor("text:Please fix the build and the tests");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Stop dictating]", { state: "gone" });
  await app.waitUntil(() => app.value("label:Prompt") === "");
  await app.waitFor("text:Please fix the build and the tests");
});

test("a session's transcript goes to the share sheet", async () => {
  const app = await open("../app/command-palette.preview.tsx", { platform: "macos", width: 1000, height: 700 });
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("label:Needs approval >> nth=0");
  await app.fake("nsh-extra/share", "answer", [{ action: "shared" }]);
  // A pointer comes to the row before it clicks: the list's one menu is for the row the pointer is on.
  await app.hover("label:Needs approval >> nth=0");
  await app.rightClick("label:Needs approval >> nth=0");
  await app.chooseMenuItem("Share transcript");
  const shares = async () => (await app.fake("nsh-extra/share", "shares")) as { title: string; text: string }[];
  for (let i = 0; i < 50 && !(await shares()).length; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const [shared] = await shares();
  expect(shared.title).toBe("Hello");
  expect(shared.text).toContain("**You:** Hello");
  expect(shared.text).toContain("echo: Hello");
  expect(shared.text).toContain("- bash: `ls`");
});

test("a narrow composer shows its permission mode as the icon alone, named in its label and tooltip", async () => {
  const app = await open("./composer.preview.tsx", { platform: "macos", width: 760, height: 700 });
  await app.waitFor("label:Wide >> label:Permission mode: Default");
  expect(app.shows("label:Wide >> text:Default")).toBe(true);
  // A narrow composer rests as a pill: its chips come with the card, once it is in use.
  await app.type("label:Narrow >> label:Prompt", "x");
  await app.waitFor("label:Narrow >> label:Permission mode: Default");
  expect(app.shows("label:Narrow >> text:Default")).toBe(false);
  await app.hover("label:Narrow >> label:Permission mode: Default");
  await app.waitFor("text:Standard behavior: prompts for dangerous operations.");
});

test("a pressed Stop holds, off, until the turn has ended, so it is asked once", async () => {
  const app = await open("./composer.preview.tsx", { platform: "macos", width: 760, height: 700 });
  await app.press("label:Wide >> role:button[Stop]");
  await app.waitFor("text:Wide: 1 stop asked");
  expect(app.enabled("label:Wide >> role:button[Stop]")).toBe(false);
  await expect(app.press("label:Wide >> role:button[Stop]")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
  await app.press("End turn Wide");
  await app.waitFor("label:Wide >> role:button[Stop]", { state: "gone" });
  // Nothing typed and no turn: the mic takes the slot.
  expect(app.shows("label:Wide >> role:button[Send]")).toBe(false);
  expect(app.shows("label:Wide >> role:button[Dictate]")).toBe(true);
  expect(app.shows("text:Wide: 1 stop asked")).toBe(true);
});

// A pending file's or image's name (`Named`): a press opens it, where a tooltip could only be hovered.
test("a pending file's name opens on a press and Escape closes it, on the desktop", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "linux", host: { params: { inMemory: true } } });
  app.onPick(() => [{ name: "quarterly-report-final-v2.txt", type: "text/plain", data: new TextEncoder().encode("x") }]);
  await app.press("role:button[Attach files]");
  await app.press("role:menuitem[Choose files…]");
  await app.waitFor("role:button[Remove quarterly-report-final-v2.txt]");
  await app.press("role:button[quarterly-report-final-v2.txt]");
  await app.waitFor("label:quarterly-report-final-v2.txt details");
  await app.keyboard.press("escape");
  await app.waitFor("label:quarterly-report-final-v2.txt details", { state: "gone" });
});

for (const platform of ["android", "ios"] as const) {
  test(`a ${platform} phone: a pending image's name opens in a sheet on a tap and Back closes it`, async () => {
    const app = await open("../conversation/session.preview.tsx", { platform });
    await app.waitFor("text:What should we work on?");
    app.onPick(() => [{ name: "cat.png", type: "image/png", data: png }]);
    await app.press("role:button[Attach files]");
    await app.press("label:Photo library");
    await app.waitFor("role:button[Remove cat.png]");
    expect(app.layout("role:button[cat.png]")?.height ?? 0).toBeGreaterThanOrEqual(44);
    await app.press("role:button[cat.png]");
    await app.waitFor("label:cat.png details sheet height");
    await app.back();
    await app.waitFor("label:cat.png details sheet height", { state: "gone" });
  });
}
