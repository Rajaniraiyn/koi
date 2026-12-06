import { readdir, readFile } from "fs/promises";
import { expect, open, test } from "nsh/test";
import app from "../../nsh.json";
import { compactWidth } from "./space";

// The layout follows the room, not the device: a narrow desktop window and a phone share it, a wide phone gets the wide one.
const preview = "./axes.preview.tsx";

const shape = (app: Awaited<ReturnType<typeof open>>) => ({
  sidebar: app.shows("id:sidebar"),
  stacked: app.shows("stacked"),
  main: app.layout("id:main"),
  region: app.shows("region compact"),
});

test("a 390-point macOS window and a 390-point Android phone share the stacked layout", async () => {
  const mac = await open(preview, { platform: "macos", width: 390, height: 844 });
  await mac.waitFor("stacked");
  const phone = await open(preview, { platform: "android", width: 390, height: 844 });
  await phone.waitFor("stacked");
  expect(shape(mac).sidebar).toBe(false);
  expect(shape(phone).main?.x).toBe(shape(mac).main?.x);
  expect(shape(phone).main?.width).toBe(shape(mac).main?.width);
  expect(shape(phone).stacked).toBe(true);
  expect(shape(phone).sidebar).toBe(false);
});

test("an 1100-point Android screen (unfolded, DeX) gets the wide layout, the sidebar beside the main pane", async () => {
  const app = await open(preview, { platform: "android", width: 1100, height: 800 });
  await app.waitFor("side by side");
  const sidebar = app.layout("id:sidebar");
  const main = app.layout("id:main");
  if (!sidebar || !main) throw new Error("no layout");
  expect(main.x).toBe(sidebar.x + sidebar.width);
  expect(app.shows("tall")).toBe(true);
});

test("the layout follows the window live: unfold, fold, landscape", async () => {
  const app = await open(preview, { platform: "android", width: 390, height: 844 });
  await app.waitFor("stacked");
  await app.setViewport(1100, 800);
  await app.waitFor("side by side");
  expect(app.shows("id:sidebar")).toBe(true);
  await app.setViewport(390, 844);
  await app.waitFor("stacked");
  // A phone in landscape: wide enough for both panes, short of height.
  await app.setViewport(844, 390);
  await app.waitFor("side by side");
  await app.waitFor("short");
});

test("near the threshold a resize settles: leaving compact takes a little more room than entering it", async () => {
  const app = await open(preview, { platform: "macos", width: 590, height: 700 });
  await app.waitFor("stacked");
  await app.setViewport(610, 700);
  expect(app.shows("stacked")).toBe(true);
  await app.setViewport(640, 700);
  await app.waitFor("side by side");
  await app.setViewport(610, 700);
  expect(app.shows("side by side")).toBe(true);
});

test("a Region gives what it holds its own room; outside one the window's applies", async () => {
  const app = await open(preview, { platform: "macos", width: 1100, height: 800 });
  await app.waitFor("side by side");
  // The region is 288 points wide in a wide window: compact inside, regular outside.
  await app.waitFor("region compact");
  expect(app.texts().filter((text) => text === "region regular").length).toBe(1);
});

test("one width threshold: nsh.json's `medium` breakpoint is the one `stacked()` reads", () => {
  expect(app.tailwind.breakpoints.medium).toBe(600);
  expect(compactWidth).toBe(app.tailwind.breakpoints.medium);
});

test("widening through 600-624: `medium:` classes apply at 600, while the structure stays stacked until it settles", async () => {
  const app = await open(preview, { platform: "macos", width: 590, height: 700 });
  await app.waitFor("stacked");
  expect(app.shows("text:medium room")).toBe(false);
  await app.setViewport(610, 700);
  await app.waitFor("text:medium room");
  expect(app.shows("stacked")).toBe(true);
  await app.setViewport(630, 700);
  await app.waitFor("side by side");
  expect(app.shows("text:medium room")).toBe(true);
  // Narrowing, they agree.
  await app.setViewport(599, 700);
  await app.waitFor("stacked");
  expect(app.shows("text:medium room")).toBe(false);
});

test("a narrow desktop window takes the stacked layout without becoming a phone: a mouse's targets, hover, a hardware keyboard", async () => {
  const app = await open(preview, { platform: "macos", width: 390, height: 844 });
  await app.waitFor("stacked");
  expect(app.shows("pointer mouse")).toBe(true);
  expect(app.shows("hovers")).toBe(true);
  expect(app.shows("hardware keyboard")).toBe(true);
  expect(app.layout("id:target")?.height).toBe(32);
});

test("a landscape phone is side by side and short, with a finger's targets", async () => {
  const app = await open(preview, { platform: "android", width: 844, height: 390 });
  await app.waitFor("side by side");
  await app.waitFor("short");
  expect(app.shows("pointer touch")).toBe(true);
  expect(app.shows("medium room")).toBe(true);
});

/** Every class string in `src/` (`.tsx` and `.ts`), generated types left out. */
async function sources(dir = ""): Promise<string[]> {
  const root = new URL("..", import.meta.url).pathname;
  const entries = await readdir(`${root}${dir}`, { withFileTypes: true });
  const found = await Promise.all(
    entries.map((entry) => {
      const path = `${dir}${entry.name}`;
      if (entry.isDirectory()) return entry.name === ".nsh" || entry.name === "node_modules" ? [] : sources(`${path}/`);
      return /\.tsx?$/.test(path) && !path.endsWith(".test.tsx") && !path.endsWith(".test.ts") ? [`${root}${path}`] : [];
    }),
  );
  return found.flat();
}

// nsh 0.8.1 applies `ios:` on the desktops too (upstream #4416, fixed by #4439 after 0.8.1): iOS looks stay in
// `conventions` and the family tokens until Koi pins a release with the fix.
test("no class uses the `ios:` variant while nsh leaks it onto the desktops", async () => {
  const files = await sources();
  expect(files.length).toBeGreaterThan(50);
  const found: string[] = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(/(?<![\w-])ios:[\w\[(-]/g)) found.push(`${file}: ${match[0]}`);
  }
  expect(found).toEqual([]);
});
