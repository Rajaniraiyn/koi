import { expect, open, test } from "nsh/test";

const frame = (app: Awaited<ReturnType<typeof open>>, selector: string) => {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`no layout for ${selector}`);
  return layout;
};

// `Contained` (error-boundary.tsx): a part that throws shows a line in its place; the rest stays, and Try again renders it anew.
test("a part that fails says so in its place, the others stay, and Try again renders it again", async () => {
  const app = await open("./error-boundary.preview.tsx", { platform: "linux", width: 800, height: 500 });
  await app.waitFor("text:This panel couldn't be shown.");
  await app.waitFor("label:Wide part >> text:/^bad render/");
  await app.waitFor("text:Healthy part");
  await app.press("text:Mend");
  await app.press("label:Wide part >> role:button[Try again]");
  await app.waitFor("label:Wide part >> text:Fragile part");
});

// Try again stands beside the error in a wide part and under it, from its start, in a narrow one, so the message keeps the width.
test("a failed part's Try again goes under its message where the part is narrow", async () => {
  const app = await open("./error-boundary.preview.tsx", { platform: "linux", width: 800, height: 500 });
  await app.waitFor("text:This dock couldn't be shown.");
  for (const [part, under] of [["Wide part", false], ["Narrow part", true]] as const) {
    const box = frame(app, `label:${part}`);
    const message = frame(app, `label:${part} >> text:/^bad render/`);
    const retry = frame(app, `label:${part} >> role:button[Try again]`);
    expect(retry.clipped).toBe(false);
    expect(retry.x + retry.width).toBeLessThanOrEqual(box.x + box.width);
    if (under) expect(retry.y).toBeGreaterThanOrEqual(message.y + message.height);
    else expect(retry.x).toBeGreaterThanOrEqual(message.x + message.width);
  }
});
