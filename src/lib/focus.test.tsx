// Where the focus goes, the composer's own keys, pasted images and each session's scroll, over agents that bill
// nothing (`conversation.preview.tsx`, `session.preview.tsx`).
import { expect, open, test } from "nsh/test";

test("on macOS the draft's composer has the focus as it opens: typing goes in", async () => {
  const app = await open("../conversation/conversation.preview.tsx", { platform: "macos", width: 1000, height: 700 });
  await app.waitFor("label:Prompt");
  await app.keyboard.press("a");
  expect(app.value("label:Prompt")).toBe("a");
});

test("on iOS the composer leaves the keyboard down until New session asks for it, once", async () => {
  const app = await open("../conversation/conversation.preview.tsx", { platform: "ios" });
  await app.waitFor("label:Prompt");
  await app.keyboard.press("a");
  expect(app.value("label:Prompt")).toBe("");
  await app.press("label:New prompt");
  await app.keyboard.press("a");
  expect(app.value("label:Prompt")).toBe("a");
});

test("the model picker gives the focus back to the composer as it closes", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.waitFor("label:Prompt");
  await app.press("role:button[Model]");
  await app.waitFor("text:Sonnet 5.5");
  await app.keyboard.press("escape");
  await app.waitFor("text:Sonnet 5.5", { state: "gone" });
  await app.keyboard.press("x");
  expect(app.value("label:Prompt")).toBe("x");
});

test("Escape stops the turn of a session the draft made, and keeps what is typed", async () => {
  const app = await open("../conversation/conversation.preview.tsx", { platform: "macos", width: 1000, height: 700 });
  await app.type("label:Prompt", "/wait");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Stop]");
  // The session's composer has the focus, as the draft's had.
  await app.keyboard.press("k");
  expect(app.value("label:Prompt")).toBe("k");
  await app.keyboard.press("escape");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  expect(app.value("label:Prompt")).toBe("k");
  // Idle, Escape does nothing.
  await app.keyboard.press("escape");
  expect(app.value("label:Prompt")).toBe("k");
});

test("a pasted image waits above the prompt; text pastes as text; another kind of file is refused", async () => {
  const app = await open("../conversation/conversation.preview.tsx", { platform: "macos", width: 1000, height: 700 });
  await app.waitFor("label:Prompt");
  await app.paste("label:Prompt", { files: ["src/assets/icon.png"] });
  await app.waitFor("label:Remove icon.png");
  expect(app.value("label:Prompt")).toBe("");
  await app.paste("label:Prompt", { text: "look at this" });
  expect(app.value("label:Prompt")).toBe("look at this");
  await app.paste("label:Prompt", { files: ["src/assets/icon.svg"] });
  await app.waitFor("text:icon.svg isn't a JPEG, PNG, GIF or WebP image");
  expect(app.count("label:Remove icon.png")).toBe(1);
});

test("a session opens again where it was left, after another was shown", async () => {
  const app = await open("../conversation/conversation.preview.tsx", { platform: "macos", width: 1000, height: 700 });
  await app.press("label:Seed");
  await app.waitFor("text:Seeded", { timeout: 15_000 });
  await app.press("label:Open long");
  await app.waitFor("text:prompt 16");
  await app.scroll("id:conversation", -2500);
  // A prompt on screen now, and where it is.
  const onScreen = () => {
    for (let turn = 1; turn <= 16; turn++) {
      const at = app.layout(`text:prompt ${turn}`);
      if (at && !at.clipped && at.y > 60 && at.y < 600) return { turn, y: at.y };
    }
    return undefined;
  };
  const before = onScreen();
  expect(before).toBeDefined();
  expect(before?.turn).toBeLessThan(14);
  await app.press("label:Open short");
  await app.waitFor("text:only prompt");
  await app.press("label:Open long");
  await app.waitFor(`text:prompt ${before?.turn}`);
  const after = app.layout(`text:prompt ${before?.turn}`);
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
});
