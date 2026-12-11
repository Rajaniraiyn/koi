import { expect, open, test } from "nsh/test";

const views = [
  ["conversation lists", "id:conversation"],
  ["composers", "label:Prompt"],
  ["tabs", "role:tab"],
] as const;

for (const view of [{ platform: "macos", width: 1300, height: 850 }, { platform: "android", width: 400, height: 800 }] as const) {
  test(`audit ${view.platform}: what stays mounted as sessions are shown one after another`, async () => {
    const app = await open("./audit.preview.tsx", { ...view, reducedMotion: true });
    await app.waitFor("Open 0", { timeout: 120_000 });
    const rows: string[] = [];
    for (let n = 0; n < 6; n++) {
      const before = app.workCounts();
      const at = Date.now();
      await app.press(`Open ${n}`);
      await app.waitFor(`text:/Prompt number 299:/`, { timeout: 60_000 });
      const after = app.workCounts();
      rows.push(JSON.stringify({ n, ms: Date.now() - at, mounts: after.mountItems - before.mountItems, ...Object.fromEntries(views.map(([name, selector]) => [name, app.count(selector)])) }));
    }
    console.log(`audit ${view.platform}\n${rows.join("\n")}`);
    expect(app.count("id:conversation")).toBeLessThanOrEqual(1);
    // What one switch mounts does not grow with the sessions seen before: parked pages are bounded.
    const mounts = rows.map((row) => JSON.parse(row).mounts as number);
    expect(Math.max(...mounts.slice(3))).toBeLessThan(Math.max(...mounts.slice(1, 3)) * 1.15);
  }, 600_000);
}
