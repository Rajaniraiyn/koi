import { expect, open, test } from "nsh/test";

/** A 1×1 PNG. */
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const png = Uint8Array.from(atob(pngBase64), (char) => char.charCodeAt(0));

test("picked images wait above the prompt, go with it to the agent and show in its bubble", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  app.onPick(() => [{ name: "cat.png", type: "image/png", data: png }]);
  await app.press("role:button[Attach images]");
  await app.waitFor("role:button[Remove cat.png]");
  expect(app.picks()[0]).toMatchObject({ kind: "images", multiple: true, limit: 4, maxDimension: 1568 });
  // An image alone is a prompt.
  expect(app.enabled("role:button[Send]")).toBe(true);
  await app.press("role:button[Remove cat.png]");
  await app.waitFor("role:button[Remove cat.png]", { state: "gone" });
  await app.press("role:button[Attach images]");
  await app.type("label:Prompt", "what is this");
  await app.press("role:button[Send]");
  // The echo agent got the text and the image, as Claude Code's and Codex's adapters take them.
  await app.waitFor(`text:echo: [{"type":"text","text":"what is this"},{"type":"image","data":"${pngBase64}","mediaType":"image/png"}]`);
  await app.waitFor("label:cat.png");
  expect(app.shows("role:button[Remove cat.png]")).toBe(false);
});

test("dictation writes what is said after what was typed, until stopped", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", "Please");
  await app.press("role:button[Dictate]");
  await app.fake("nsh-extra/speech", "hear", ["fix the build"]);
  await app.waitFor("text:Please fix the build");
  await app.press("role:button[Stop dictation]");
  await app.waitFor("role:button[Dictate]");
  expect(app.shows("text:Please fix the build")).toBe(true);
});

test("a session's transcript goes to the share sheet", async () => {
  const app = await open("../sidebar/sidebar.preview.tsx", { platform: "macos", width: 1000, height: 700 });
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("label:Needs approval >> nth=0");
  await app.fake("nsh-extra/share", "answer", [{ action: "shared" }]);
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
  expect(app.shows("label:Narrow >> label:Permission mode: Default")).toBe(true);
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
  expect(app.shows("label:Wide >> role:button[Send]")).toBe(true);
  expect(app.shows("text:Wide: 1 stop asked")).toBe(true);
});
