import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1000, height: 700 } as const;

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
  await app.waitFor("text:Approve");
  await app.waitFor("label:Session actions");
  // A right click opens the system's context menu (`Menu.popup`), not a drawn one.
  await app.rightClick("text:Approve");
  expect(app.menu()?.map((entry) => entry.label)).toEqual(["New session in this workspace", "Copy workspace path", "Share transcript", "Delete session…"]);
  let asked = "";
  app.onDialog((dialog) => ((asked = dialog.title ?? ""), "Delete"));
  await app.chooseMenuItem("Delete session…");
  expect(app.menu()).toBeNull();
  expect(asked).toBe("Delete “Hello”?");
  await app.waitFor("text:Approve", { state: "gone" });
});

test("a workspace folds its sessions away, and the search field narrows them by title", async () => {
  const app = await open("./home.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.type("text:Ask anything", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:Approve");
  await app.press("label:Collapse work");
  await app.waitFor("text:Approve", { state: "gone" });
  await app.press("label:Expand work");
  await app.waitFor("text:Approve");
  await app.type("label:Search sessions", "nothing like it");
  await app.waitFor("text:/No sessions match/");
  await app.press("label:Clear search");
  await app.waitFor("text:Approve");
});
