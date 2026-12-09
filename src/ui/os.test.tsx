import { expect, open, test } from "nsh/test";
import base from "../../theme.json";

// The OS token layer (src/theme/tokens.ts `osTokens`), measured on each desktop OS in the same 1100×800 window, so
// only the OS changes: its type roles, its radii and hairline, its selection, and the neutral selection a window shows
// without the focus. Sources: Apple's HIG (macOS built-in text styles), Fluent 2 (Windows type ramp, Windows 11
// geometry); Linux is one neutral baseline. macOS's segmented control is AppKit's (`conventions.systemControls`), which
// headless draws nothing of, so only Koi's own (Windows, Linux) shows its thumb in the selection.
const preview = "./os.preview.tsx";
const expected = {
  macos: { body: 13, meta: 11, title: 15, radius: 10, control: 8, pane: 12, hairline: 0.5, tinted: true, drawnSegments: false },
  windows: { body: 14, meta: 12, title: 16, radius: 8, control: 4, pane: 8, hairline: 1, tinted: true, drawnSegments: true },
  linux: { body: 14, meta: 12, title: 16, radius: 10, control: 6, pane: 12, hairline: 1, tinted: false, drawnSegments: true },
} as const;
type Os = keyof typeof expected;

/** theme.json's neutral selection over the sidebar, as `viewStyle` reports a color (`#rrggbbaa`): the foreground at 8%. */
const neutral = `${base.cssVars.light.foreground}${Math.round(0.08 * 255).toString(16).padStart(2, "0")}`;

const selections: Partial<Record<Os, string>> = {};

for (const os of ["macos", "windows", "linux"] as const)
  test(`${os}: the OS's type, radii, hairline and selection land, and a window without the focus shows the neutral selection`, async () => {
    const want = expected[os];
    const app = await open(preview, { platform: os, width: 1100, height: 800 });
    await app.waitFor("text:Chosen session");
    const length = (name: string) => Number(app.texts().find((text) => text.startsWith(`${name} `))?.slice(name.length + 1));
    expect(app.spanStyle("text:Body").fontSize).toBe(want.body);
    expect(app.spanStyle("text:Meta").fontSize).toBe(want.meta);
    expect(length("text-title")).toBe(want.title);
    expect(length("radius")).toBe(want.radius);
    expect(length("radius-control")).toBe(want.control);
    expect(length("radius-pane")).toBe(want.pane);
    expect(length("hairline")).toBe(want.hairline);
    // Windows' type is Segoe UI Variable; the others the system's UI font.
    if (os === "windows") expect(app.spanStyle("text:Body").fontFamily ?? "").toMatch(/^Segoe UI Variable/);
    else expect(app.spanStyle("text:Body").fontFamily ?? "").toBe("");
    // The selection: tinted with the accent on macOS and Windows, neutral on Linux.
    const row = "id:sidebar-row";
    const thumb = "id:segment-thumb";
    await app.waitFor(want.drawnSegments ? thumb : row);
    const selected = app.viewStyle(row)?.backgroundColor ?? "";
    // The segmented control's thumb is the same selection.
    if (want.drawnSegments) expect(app.viewStyle(thumb)?.backgroundColor).toBe(selected);
    if (want.tinted) expect(selected.toLowerCase()).not.toBe(neutral.toLowerCase());
    else expect(selected.toLowerCase()).toBe(neutral.toLowerCase());
    selections[os] = selected;
    // Without the focus: the neutral selection on every OS.
    await app.setLifecycle("inactive");
    await app.waitUntil(() => (app.viewStyle(row)?.backgroundColor ?? "").toLowerCase() === neutral.toLowerCase());
    if (want.drawnSegments) expect((app.viewStyle(thumb)?.backgroundColor ?? "").toLowerCase()).toBe(neutral.toLowerCase());
    await app.setLifecycle("active");
    await app.waitUntil(() => app.viewStyle(row)?.backgroundColor === selected);
  });

test("each desktop OS shows its own selection", () => {
  const seen = Object.values(selections);
  console.log(JSON.stringify(selections));
  if (seen.length === 3) expect(new Set(seen).size).toBe(3);
});

test("the segmented control's one thumb comes into the segment a press chooses (a shared element) and goes back", async () => {
  const app = await open(preview, { platform: "linux", width: 1100, height: 800 });
  const thumb = "id:segment-thumb";
  const under = (label: string) => {
    const at = app.layout(thumb);
    const segment = app.layout(`role:radio[${label}]`);
    return !!at && !!segment && Math.abs(at.x - segment.x) < 1 && Math.abs(at.width - segment.width) < 1;
  };
  await app.waitFor(thumb);
  expect(under("Light")).toBe(true);
  await app.press("role:radio[Dark]");
  await app.waitUntil(() => under("Dark"));
  expect(app.count(thumb)).toBe(1);
  await app.press("role:radio[Light]");
  await app.waitUntil(() => under("Light"));
});
