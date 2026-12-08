import { expect, open, test } from "nsh/test";

for (const platform of ["ios", "android"] as const) {
  test(`a ${platform} settings choice has a titled sheet with a grabber and a checked row`, async () => {
    const app = await open("./sheet.preview.tsx", { platform });
    await app.press("label:Display density");
    await app.waitFor("label:Display density sheet height");
    expect(app.shows("role:header[Display density]")).toBe(true);
    expect(app.accessibility("role:menuitemradio[Normal density]")?.checked).toBe("true");
    await app.press("role:menuitemradio[Compact density]");
    await app.waitFor("label:Display density sheet height", { state: "gone" });
    expect(app.shows("text:compact")).toBe(true);
  });
}

test("the next composer sheet waits for the native exit and uses its own height", async () => {
  const app = await open("./sheet.preview.tsx", { platform: "android" });
  await app.press("role:button[Tall sheet]");
  await app.waitFor("label:Tall sheet sheet height");
  const tallTop = app.layout("label:Tall sheet sheet height")!.y;
  await app.press("role:button[Open next]");
  await app.waitFor("label:Short sheet sheet height");
  expect(app.shows("label:Tall sheet sheet height")).toBe(false);
  expect(app.shows("text:Previous sheet closed")).toBe(true);
  await app.waitUntil(() => (app.layout("label:Short sheet sheet height")?.y ?? 0) > tallTop + 200);
});

test("a touch settings sheet can be used with a hardware keyboard", async () => {
  const app = await open("./sheet.preview.tsx", { platform: "android" });
  await app.press("label:Display density");
  await app.waitFor("label:Display density sheet height");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("label:Display density sheet height", { state: "gone" });
  expect(app.shows("text:compact")).toBe(true);
});
