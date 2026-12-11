import { expect, open, test } from "nsh/test";

const row = "text:/^The prompt cache expired 3 hours ago/";

// stale-cache.test.tsx draws the notice outside any tray; this one is the real Conversation, whose composer owns the tray.
for (const [name, options] of [["desktop", { platform: "macos" as const, width: 1100, height: 800 }], ["phone", { platform: "android" as const, width: 360, height: 720 }]] as const) {
  test(`on ${name} an old conversation's expired cache shows in the real composer's tray, above the prompt, with its actions`, async () => {
    const app = await open("./stale-cache-tray.preview.tsx", options);
    await app.waitFor(row);
    const notice = app.layout(row);
    const compact = app.layout("role:button[Compact]");
    const prompt = app.layout("label:Prompt");
    if (!notice || !compact || !prompt) throw new Error("the tray's notice, its action or the prompt has no layout");
    expect(compact.clipped).toBe(false);
    expect(compact.x + compact.width).toBeLessThanOrEqual(options.width);
    expect(notice.y + notice.height).toBeLessThanOrEqual(prompt.y);
  });
}
