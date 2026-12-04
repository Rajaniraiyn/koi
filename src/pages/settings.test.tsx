import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("Settings opens from the sidebar, switches the scheme and the accent, and closes", async () => {
  const app = await open("../../app.tsx", desktop);
  await app.press("label:Settings");
  await app.waitFor("text:Appearance");
  for (const section of ["Devices", "Agents", "About"]) expect(app.shows(`text:${section}`)).toBe(true);
  const saved = () => JSON.parse(app.storage().appearance ?? "{}");
  await app.press("text:Dark");
  await app.waitUntil(() => saved().scheme === "dark");
  await app.press("label:Blue");
  await app.waitUntil(() => saved().accent === "blue");
  // Kept between launches.
  await app.reopen();
  await app.press("label:Settings");
  await app.waitFor("text:Appearance");
  expect(saved()).toEqual({ scheme: "dark", accent: "blue" });
  await app.press("label:Close settings");
  await app.waitFor("text:Appearance", { state: "gone" });
});
