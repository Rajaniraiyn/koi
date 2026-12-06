import { expect, open, test } from "nsh/test";

test("a machine that refuses its token stays listed, not paired and not retried, and Pair again opens the connect dialog for it", async () => {
  const app = await open("./unpaired.preview.tsx", { platform: "macos", width: 600, height: 500 });
  await app.waitFor("role:button[Pair again with desk:1]");
  expect(app.shows("text:desk:1")).toBe(true);
  expect(app.shows("text:Not paired · Pair again")).toBe(true);
  // Never tried again: no Connecting… or Reconnect for it.
  await app.wait(50);
  expect(app.shows("text:Connecting…")).toBe(false);
  expect(app.shows("role:button[Reconnect to desk:1]")).toBe(false);

  await app.press("role:button[Pair again with desk:1]");
  await app.waitFor("label:Connect to a machine");
  // Its address filled in, the code left to type, and why.
  expect(app.value("label:Address")).toBe("desk:1");
  expect(app.value("label:Pairing code")).toBe("");
  expect(app.shows("text:/no longer knows this device/")).toBe(true);
});
