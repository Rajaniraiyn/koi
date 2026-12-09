import { expect, open, test } from "nsh/test";
import app from "../../nsh.json";
import { compactWidth, heights, widths } from "./space";

// The layout follows the room, not the device: a narrow desktop window and a phone share it, an unfolded phone gets the
// wide one, and a short room (a phone on its side) takes one pane.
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
  // A phone in landscape: wide, but too short for a docked sidebar beside the content.
  await app.setViewport(844, 390);
  await app.waitFor("short");
  await app.waitFor("stacked");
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

test("one ladder of width classes: nsh.json's breakpoints are the window's, its container sizes of the same names a part's", () => {
  expect([widths.medium, widths.expanded, widths.large]).toEqual([600, 840, 1200]);
  expect(compactWidth).toBe(app.tailwind.breakpoints.medium);
  expect(app.tailwind.container.medium).toBe(widths.medium);
  expect(app.tailwind.container.expanded).toBe(widths.expanded);
  expect(app.tailwind.container.large).toBe(widths.large);
  // Material's height classes.
  expect([heights.medium, heights.expanded]).toEqual([480, 900]);
});

test("each axis has its class: a tiled desktop window is medium and keeps its sidebar, a large one is large", async () => {
  const tile = await open(preview, { platform: "linux", width: 757, height: 900 });
  await tile.waitFor("window medium by expanded");
  expect(tile.shows("side by side")).toBe(true);
  expect(tile.shows("structure medium")).toBe(true);
  const wide = await open(preview, { platform: "linux", width: 1400, height: 700 });
  await wide.waitFor("window large by medium");
  // Leaving a class upward takes the band; coming back down does not.
  await wide.setViewport(1190, 700);
  await wide.waitFor("window expanded by medium");
  await wide.setViewport(1215, 700);
  expect(wide.shows("window expanded by medium")).toBe(true);
  await wide.setViewport(1230, 700);
  await wide.waitFor("window large by medium");
});

test("a compact height demotes the structure one class: a short desktop window keeps its sidebar only when large", async () => {
  const large = await open(preview, { platform: "linux", width: 1300, height: 450 });
  await large.waitFor("structure expanded");
  expect(large.shows("side by side")).toBe(true);
  expect(large.shows("short")).toBe(true);
  const expanded = await open(preview, { platform: "linux", width: 1000, height: 450 });
  await expanded.waitFor("structure medium");
  expect(expanded.shows("stacked")).toBe(true);
});

test("the layout's direction follows the user's language", async () => {
  const ltr = await open(preview, { platform: "android", width: 390, height: 844 });
  await ltr.waitFor("left to right");
  const rtl = await open(preview, { platform: "android", width: 390, height: 844, locale: "ar-EG" });
  await rtl.waitFor("right to left");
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

test("a landscape phone is wide and short: one pane and the drawer, with a finger's targets", async () => {
  const app = await open(preview, { platform: "android", width: 844, height: 390 });
  await app.waitFor("window expanded by compact");
  await app.waitFor("structure medium");
  await app.waitFor("stacked");
  expect(app.shows("pointer touch")).toBe(true);
  expect(app.shows("direct")).toBe(true);
  expect(app.shows("medium room")).toBe(true);
});
