import { expect, open, test } from "nsh/test";

// The token mix (`usage-charts.tsx`): its donut's hole says the largest part at rest, and the part a legend row picks
// (a button for every input: a click, a tap, Enter), with the same words for a screen reader. The preview's Turn page
// draws a cache-heavy turn's card twice (the card's width and the sheet's): the first is the one checked.
const preview = "../conversation/usage.preview.tsx";
const mix = "label:Token mix >> nth=0";
const cacheReads = "role:button[/^Cache reads, 431,500 tokens/] >> nth=0";

async function turnCard(platform: "linux" | "android" | "ios") {
  const app = await open(preview, { platform, width: 900, height: 900 });
  await app.press("role:button[Turn]");
  await app.waitFor(mix);
  expect(app.shows("text:cached")).toBe(true);
  expect(app.accessibility(mix)?.value).toBe("463,200 tokens, 93% cached");
  return app;
}

for (const platform of ["linux", "android", "ios"] as const)
  test(`${platform}: a legend row's press picks its part, the hole and a screen reader say it exactly, a second press lets go`, async () => {
    const app = await turnCard(platform);
    await app.press(cacheReads);
    await app.waitFor("text:431,500");
    expect(app.accessibility(mix)?.value).toBe("Cache reads, 431,500 tokens, 93%");
    expect(app.accessibility(cacheReads)?.selected).toBe(true);
    await app.press(cacheReads);
    await app.waitFor("text:431,500", { state: "gone" });
    expect(app.accessibility(mix)?.value).toBe("463,200 tokens, 93% cached");
  });

// A session's usage from its ⋯ menu: a dialog with a pointer, the bottom sheet for a finger in a compact room.
test("a session's usage is a dialog on a desktop and a sheet on a phone, with the same figures and model shares", async () => {
  for (const platform of ["linux", "android"] as const) {
    const app = await open(preview, { platform, width: platform === "linux" ? 900 : 390, height: 900 });
    await app.press("role:button[Session]");
    await app.press("role:button[Open dialog]");
    await app.waitFor("label:Session usage >> text:Replies");
    expect([platform, app.shows("label:Session usage sheet height")]).toEqual([platform, platform === "android"]);
    expect(app.shows("label:Session usage >> text:By model")).toBe(true);
    expect(app.shows("label:/^claude-sonnet-4-5, Claude Code, 302k tokens · \\$0.31, 18% of the tokens$/")).toBe(true);
  }
});
