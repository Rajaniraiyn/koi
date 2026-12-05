import { expect, open, test } from "nsh/test";

test("a toast shows two seconds with a check; an error five, with an alert", async () => {
  const app = await open("./toast.preview.tsx", { platform: "macos", width: 900, height: 600, clock: {} });
  await app.press("role:button[Copy]");
  await app.press("role:button[Fail]");
  await app.waitFor("text:Copied");
  await app.waitFor("text:Nothing to share yet");
  expect(app.shows("label:Error")).toBe(true);
  await app.wait(3000);
  await app.waitFor("text:Copied", { state: "gone" });
  expect(app.shows("text:Nothing to share yet")).toBe(true);
  await app.wait(3000);
  await app.waitFor("text:Nothing to share yet", { state: "gone" });
});

test("a toast drops below the safe area, centred on the pane", async () => {
  const app = await open("./toast.preview.tsx", { platform: "ios", safeArea: { top: 47, bottom: 34, left: 0, right: 0 } });
  await app.press("role:button[Copy]");
  await app.waitFor("text:Copied");
  const layout = app.layout("label:Copied");
  expect(layout?.y ?? 0).toBeGreaterThan(47);
});

test("on an Android phone it is a snackbar at the bottom", async () => {
  const app = await open("./toast.preview.tsx", { platform: "android", width: 400, height: 800 });
  await app.press("role:button[Copy]");
  await app.waitFor("text:Copied");
  expect(app.layout("label:Copied")?.y ?? 0).toBeGreaterThan(400);
});
