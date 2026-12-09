import { expect, open, test } from "nsh/test";

const shapes = ["portrait.png", "landscape.png", "wide.png", "tiny.png"];

// The viewer fades in and out over the transcript: the thumbnail it opened from stays where it was (no shared morph to
// hand it over, so nothing is taken out, made again or decoded again), with motion and without.
for (const reducedMotion of [false, true]) {
  test(`each shape opens full screen and closes while its thumbnail stays put${reducedMotion ? ", with less motion" : ""}`, async () => {
    const app = await open("./attachments.preview.tsx", { platform: "linux", width: 900, height: 900, reducedMotion });
    await app.waitFor("id:second");
    for (const name of shapes) {
      const thumb = `id:second >> role:button[Open ${name}]`;
      const before = app.layout(thumb);
      await app.press(thumb);
      await app.waitFor("role:button[Close image]");
      expect(app.shows(`${thumb} >> label:${name}`)).toBe(true);
      expect(app.layout(thumb)).toEqual(before);
      await app.press("role:button[Close image]");
      await app.waitFor("role:button[Close image]", { state: "gone" });
      expect(app.shows(`${thumb} >> label:${name}`)).toBe(true);
      expect(app.layout(thumb)).toEqual(before);
    }
  });
}

test("a pending image of any shape is removed and the others stay", async () => {
  const app = await open("./attachments.preview.tsx", { platform: "linux", width: 900, height: 900 });
  await app.waitFor("text:Pending: 4");
  await app.press("role:button[Remove pending wide.png]");
  await app.waitFor("text:Pending: 3");
  expect(app.shows("role:button[Remove pending wide.png]")).toBe(false);
  for (const name of ["portrait.png", "landscape.png", "tiny.png"]) expect(app.shows(`role:button[Remove pending ${name}]`)).toBe(true);
});
