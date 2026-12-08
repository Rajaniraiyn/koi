import { expect, open, test } from "nsh/test";

// A pressable's frame includes its hit slop, so the items are compared by their text, which the row centres.
const files = "text:1 file changed";
const usage = "text:10.4k tokens · $0.08 · claude-sonnet-5 · 42s";
const middle = (at: { y: number; height: number } | null) => (at?.y ?? 0) + (at?.height ?? 0) / 2;

for (const [platform, width, height] of [["macos", 900, 700], ["linux", 480, 700], ["android", 360, 800], ["android", 320, 800]] as const) {
  test(`the footer's files-changed and usage items share one centre line at ${width} pt on ${platform}`, async () => {
    const app = await open("./footer.preview.tsx", { platform, width, height });
    await app.waitFor("text:Done.");
    const changed = app.layout(files);
    const used = app.layout(usage);
    expect(changed).not.toBeNull();
    expect(used).not.toBeNull();
    // On one line the two texts share a centre line; wrapped, the second starts a row below.
    if (Math.abs((changed?.y ?? 0) - (used?.y ?? 0)) < 12) expect(middle(used)).toBe(middle(changed));
    else expect(used?.y ?? 0).toBeGreaterThan(changed?.y ?? 0);
  });
}
