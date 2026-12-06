import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1000, height: 700 } as const;
/** The session's row in the sidebar: its mark says it needs approval (the approval itself says so in words). */
const row = "label:Needs approval >> nth=0";
const inSidebar = (app: { count(selector: string): number }) => app.count("label:Needs approval") > app.count("text:Needs approval");

test("a workspace's New session opens the draft, which its first prompt makes a session; its context menu deletes it", async () => {
  const app = await open("./sidebar.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.waitFor("label:Prompt");
  expect(app.enabled("role:button[Send]")).toBe(false);
  // No session yet: the draft makes none until it is sent.
  expect(app.shows("text:now")).toBe(false);
  await app.type("label:Prompt", "Hello");
  expect(app.enabled("role:button[Send]")).toBe(true);
  await app.press("role:button[Send]");
  // The echo agent asks for an approval: the row says so, and the bar shows the session.
  await app.waitUntil(() => inSidebar(app));
  await app.waitFor("label:Session actions");
  // A right click opens the system's context menu (`Menu.popup`), not a drawn one.
  await app.rightClick(row);
  expect(app.menu()?.map((entry) => entry.label)).toEqual(["New session in this workspace", "Copy workspace path", "Share transcript", "Delete session…"]);
  let asked = "";
  app.onDialog((dialog) => ((asked = dialog.title ?? ""), "Delete"));
  await app.chooseMenuItem("Delete session…");
  expect(app.menu()).toBeNull();
  expect(asked).toBe("Delete “Hello”?");
  await app.waitFor(row, { state: "gone" });
});

test("a workspace folds its sessions away, and the search field narrows them by title", async () => {
  const app = await open("./sidebar.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitUntil(() => inSidebar(app));
  // Folded, its row goes (its age with it), and the heading's mark carries the session's state.
  await app.press("label:Collapse work");
  await app.waitFor("text:now", { state: "gone" });
  expect(inSidebar(app)).toBe(true);
  await app.press("label:Expand work");
  await app.waitFor("text:now");
  await app.type("label:Search sessions", "nothing like it");
  await app.waitFor("text:/No sessions match/");
  await app.press("label:Clear search");
  await app.waitUntil(() => inSidebar(app));
});

test("the draft's workspace is marked; with its last workspace removed, the machine says it has none and offers to add one", async () => {
  const app = await open("./sidebar.preview.tsx", desktop);
  // No sessions yet: no search field.
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("role:button[New session in work]");
  await app.waitUntil(() => app.accessibility("label:Collapse work")?.selected === true);
  app.onDialog(() => "Remove");
  await app.rightClick("label:Collapse work");
  await app.chooseMenuItem("Remove workspace");
  await app.waitFor("text:No workspaces yet");
  // One machine: the main pane's welcome offers it, not a second button in the sidebar.
  expect(app.shows("role:button[Add workspace on preview]")).toBe(false);
});

test("the sidebar's lines share one grid: one row height, the labels on one column, the marks on another", async () => {
  const app = await open("./sidebar.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitUntil(() => inSidebar(app));
  const at = (selector: string) => {
    const layout = app.layout(selector);
    if (!layout) throw new Error(`${selector} is not on screen`);
    return layout;
  };
  // A workspace's heading, a session's row, the search field and Settings: one height.
  const heading = at("label:Collapse work");
  expect(at("label:Settings").height).toBe(heading.height);
  expect(at("label:Search sessions").height).toBe(heading.height);
  // The workspace's name, its session's title and the search field's text start on one line.
  const column = at("text:work >> nth=0").x;
  expect(at("text:Hello >> nth=0").x).toBe(column);
  expect(at("label:Search sessions").x).toBe(column);
  expect(at("text:Settings >> nth=0").x).toBe(column);
  // The session's state mark sits in the column before it, as wide as an icon.
  const mark = at("label:Needs approval >> nth=0");
  expect(mark.x + mark.width).toBeLessThan(column);
  expect(mark.x).toBeGreaterThan(heading.x);
});
