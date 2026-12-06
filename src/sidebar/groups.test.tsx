import { expect, open, test } from "nsh/test";

const desktop = (platform: "macos" | "linux") => ({ platform, width: 1000, height: 700 }) as const;
const ready = async (app: { count(selector: string): number; waitUntil(check: () => boolean): Promise<void> }) => app.waitUntil(() => app.count("label:Needs approval") === 3);

function at(app: { layout(selector: string): { x: number; y: number; width: number; height: number } | null }, selector: string) {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`${selector} is not on screen`);
  return layout;
}

test("a session waiting on an approval says so with its mark's shape, not a label taking its title's room", async () => {
  const app = await open("./groups.preview.tsx", desktop("macos"));
  await ready(app);
  // Its row keeps its age, and the title most of the row's width.
  expect(app.shows("text:Needs approval")).toBe(false);
  const title = at(app, "text:Fix the alpha build on every platform");
  const row = at(app, "label:Collapse alpha");
  expect(title.width).toBeGreaterThan(row.width * 0.7);
});

test("a workspace a search hides leaves no gap: the groups it shows are a group's step apart", async () => {
  const app = await open("./groups.preview.tsx", desktop("macos"));
  await ready(app);
  const step = (above: string, below: string) => {
    const end = at(app, above);
    return at(app, below).y - (end.y + end.height);
  };
  // Newest first: Gamma's session, then Beta's heading, the step between two groups.
  const between = step("text:Fix gamma", "label:Collapse beta");
  expect(between).toBeGreaterThan(0);
  await app.press("role:button[Search]");
  await app.type("label:Search sessions", "Fix");
  await app.waitFor("label:Collapse beta", { state: "gone" });
  expect(step("text:Fix gamma", "label:Collapse alpha")).toBe(between);
});

test("Settings' shortcut is drawn as keys, as each system writes it", async () => {
  const linux = await open("./groups.preview.tsx", desktop("linux"));
  expect(linux.shows("label:Ctrl+,")).toBe(true);
  expect(linux.shows("text:Ctrl")).toBe(true);
  expect(linux.shows("text:,")).toBe(true);
  const mac = await open("./groups.preview.tsx", desktop("macos"));
  expect(mac.shows("text:⌘,")).toBe(true);
});
