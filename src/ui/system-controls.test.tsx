import { expect, open, test } from "nsh/test";

// The OS axis (`conventions.systemControls`): the system's switch and segmented control on iOS and macOS; Koi's own on
// Android (Material 3 Expressive's switch, `conventions.drawnControls`), Windows and Linux. Headless draws no native
// component, so the system's show as the absence of Koi's own:
// Koi's switch is a `role:switch`, its segmented control a `Theme` radio group with its segments' text.
const preview = "./system-controls.preview.tsx";
const cases = [
  { os: "ios", switch: true, segmented: true },
  { os: "android", switch: false, segmented: false },
  { os: "linux", switch: false, segmented: false },
  { os: "macos", switch: true, segmented: true },
  { os: "windows", switch: false, segmented: false },
] as const;

for (const uses of cases)
  test(`${uses.os}: the switch is ${uses.switch ? "the system's" : "Koi's own"}, the segmented control ${uses.segmented ? "the system's" : "Koi's own"}`, async () => {
    const app = await open(preview, { platform: uses.os });
    await app.waitFor("text:Notify");
    expect(app.shows("role:switch")).toBe(!uses.switch);
    expect(app.shows("role:radiogroup[Theme]")).toBe(!uses.segmented);
    expect(app.shows("text:Light")).toBe(!uses.segmented);
  });

test("android: Koi's switch is Material 3's, a 52 by 32 track", async () => {
  const app = await open(preview, { platform: "android" });
  await app.waitFor("role:switch[Notify]");
  expect(app.layout("role:switch[Notify]")).toMatchObject({ width: 52, height: 32 });
});
