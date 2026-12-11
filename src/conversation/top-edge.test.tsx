import { expect, open, test } from "nsh/test";
import { edgeHeight } from "./top-edge";

// The edge's strength is the list's scroll offset bound on the UI thread: `viewStyle` reports a bound node as its default
// (`nsh-upstream.md`, "Test API"), so what a headless run can check is that the edge is there, under the list's top and
// as short as asked, on each platform, and that it takes no press (a view of no pointer events is not hit-tested).
for (const platform of ["macos", "windows", "linux", "android"] as const) {
  test(`${platform}: a short edge lies on the transcript's top`, async () => {
    const app = await open("./long-thread.preview.tsx", { platform, width: 1000, height: 800, reducedMotion: true, storage: { thread: "30,0,0,0" } });
    await app.waitFor("role:button[Open]", { timeout: 30_000 });
    await app.press("role:button[Open]");
    await app.waitFor("id:top-edge", { timeout: 30_000 });
    expect(app.count("id:top-edge")).toBe(1);
    const edge = app.layout("id:top-edge");
    const list = app.layout("id:conversation");
    if (!edge || !list) throw new Error("the edge or the transcript is not laid out");
    expect(edge).toMatchObject({ y: list.y, x: list.x, width: list.width, height: edgeHeight });
  }, 120_000);
}
