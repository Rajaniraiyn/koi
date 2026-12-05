import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1000, height: 700 } as const;
/** The session's row in the sidebar says it needs approval (as do the bar and the approval itself, after it). */
const row = "text:Needs approval >> nth=0";
const inSidebar = (app: { count(selector: string): number }) => app.count("text:Needs approval") === 3;

test("a workspace's New session opens the draft, which its first prompt makes a session; its context menu deletes it", async () => {
  const app = await open("./home.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.waitFor("text:Ask anything");
  expect(app.enabled("role:button[Send]")).toBe(false);
  // No session yet: the draft makes none until it is sent.
  expect(app.shows("text:now")).toBe(false);
  await app.type("text:Ask anything", "Hello");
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
  const app = await open("./home.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.type("text:Ask anything", "Hello");
  await app.press("role:button[Send]");
  await app.waitUntil(() => inSidebar(app));
  await app.press("label:Collapse work");
  await app.waitUntil(() => !inSidebar(app));
  await app.press("label:Expand work");
  await app.waitUntil(() => inSidebar(app));
  await app.type("label:Search sessions", "nothing like it");
  await app.waitFor("text:/No sessions match/");
  await app.press("label:Clear search");
  await app.waitUntil(() => inSidebar(app));
});

test("the draft's workspace is marked; with its last workspace removed, the machine says it has none and offers to add one", async () => {
  const app = await open("./home.preview.tsx", desktop);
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
