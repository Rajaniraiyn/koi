import { expect, open, test } from "nsh/test";
import { desktop } from "../forms";

/** The session's row in the sidebar: its mark says it needs approval (the approval itself says so in words). */
const row = "label:Needs approval >> nth=0";
const inSidebar = (app: { count(selector: string): number }) => app.count("label:Needs approval") > app.count("text:Needs approval");

test("a workspace's New session opens the draft, which its first prompt makes a session; its context menu deletes it", async () => {
  const app = await open("../app/command-palette.preview.tsx", desktop.macos);
  await app.press("role:button[New session in work]");
  await app.waitFor("label:Prompt");
  // Nothing to send: the mic holds Send's slot.
  expect(app.shows("role:button[Send]")).toBe(false);
  // No session yet: the draft makes none until it is sent.
  expect(app.shows("text:now")).toBe(false);
  await app.type("label:Prompt", "Hello");
  expect(app.enabled("role:button[Send]")).toBe(true);
  await app.press("role:button[Send]");
  // The echo agent asks for an approval: the row says so, and the bar shows the session.
  await app.waitUntil(() => inSidebar(app));
  await app.waitFor("label:Session actions");
  await app.rightClick(row);
  expect(app.menu()?.map((entry) => entry.label)).toEqual(["New session in this workspace", "Copy workspace path", "Share transcript", "Archive session", "Delete session…"]);
  expect(app.shows("role:menuitem[Delete session…]")).toBe(false);
  let asked = "";
  app.onDialog((dialog) => ((asked = dialog.title ?? ""), "Delete"));
  await app.chooseMenuItem("Delete session…");
  expect(app.menu()).toBeNull();
  expect(asked).toBe("Delete “Hello”?");
  await app.waitFor(row, { state: "gone" });
});

test("a workspace folds its sessions away, and the search field narrows them by title", async () => {
  const app = await open("../app/command-palette.preview.tsx", desktop.macos);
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
  // The search field opens from its icon in the sidebar's one top line.
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("role:button[Search]");
  await app.type("label:Search sessions", "nothing like it");
  await app.waitFor("text:/No sessions match/");
  await app.press("label:Clear search");
  await app.waitUntil(() => inSidebar(app));
});

test("the draft adds no line and no fill to the sidebar; with its last workspace removed, the machine says it has none and offers to add one", async () => {
  const app = await open("../app/command-palette.preview.tsx", desktop.macos);
  // No sessions yet: no search field.
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("role:button[New session in work]");
  await app.waitFor("label:Prompt");
  // The main pane shows the draft; the sidebar stays quiet: its heading neither selected nor filled.
  expect(app.accessibility("label:Collapse work")?.selected).toBeFalsy();
  expect(app.viewStyle("id:sidebar-row >> nth=0")?.backgroundColor ?? null).toBeNull();
  app.onDialog(() => "Remove");
  await app.rightClick("label:Collapse work");
  await app.chooseMenuItem("Remove workspace");
  await app.waitFor("text:No workspaces yet");
  // One machine: the main pane's welcome offers it, not a second button in the sidebar.
  expect(app.shows("role:button[Add workspace on preview]")).toBe(false);
});

test("the sidebar's lines share one grid: the headings' row height, the marks on their heading's edge, the meta trailing", async () => {
  const app = await open("../app/command-palette.preview.tsx", desktop.macos);
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitUntil(() => inSidebar(app));
  const at = (selector: string) => {
    const layout = app.layout(selector);
    if (!layout) throw new Error(`${selector} is not on screen`);
    return layout;
  };
  // A workspace's heading, a session's row, the search field and Settings: one height, on one leading edge.
  const heading = at("label:Collapse work");
  expect(at("label:Settings").height).toBe(heading.height);
  expect(at("label:Settings").x).toBe(heading.x);
  // The workspace's name and its session's harness mark start on one line, the title after the mark.
  const column = at("text:work >> nth=0").x;
  expect(at("id:sidebar-mark >> nth=0").x).toBe(column);
  expect(at("text:Hello >> nth=0").x).toBeGreaterThan(column);
  // The session's state mark trails its title, inside the row.
  const mark = at("label:Needs approval >> nth=0");
  expect(mark.x).toBeGreaterThan(column);
  expect(mark.x + mark.width).toBeLessThanOrEqual(heading.x + heading.width);
});

// A finger in a wide room (an Android tablet, an unfolded foldable): the drawn menu at the finger, as Android's own
// tablet apps do; a phone's compact room gets the sheet (src/ui/actions.test.tsx).
test("on an Android tablet a long press on a session row opens its actions in the app's drawn menu, never Android's popup menu", async () => {
  const app = await open("../app/command-palette.preview.tsx", { platform: "android", width: 1000, height: 700 });
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:now");
  await app.longPress("text:now");
  await app.waitFor("role:menuitem[Delete session…]");
  expect(app.menu()).toBeNull();
  expect(app.shows("label:Hello sheet height")).toBe(false);
  let asked = "";
  app.onDialog((dialog) => ((asked = dialog.title ?? ""), "Delete"));
  await app.press("role:menuitem[Delete session…]");
  await app.waitUntil(() => asked === "Delete “Hello”?");
  await app.waitFor(row, { state: "gone" });
});
