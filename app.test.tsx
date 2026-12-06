import { type App, expect, open, test } from "nsh/test";
import { until } from "./src/sync/testing";

const desktop = { platform: "macos", width: 1100, height: 720 } as const;
/** The system's folder dialog (`koi-folder-picker`), answering `path`; without one it fails, and the tree stands in. */
const folderDialog = (path?: string) => ({
  "koi-folder-picker": {
    "FolderPicker.pick": () => {
      if (!path) throw new Error("no dialog");
      return path;
    },
  },
});
/** The sidebar's foot: the sidebar shows. */
const sidebarShown = "role:button[Settings]";
/** The stacked drawer, out or shut as it tells a screen reader: shut, it stays drawn at nothing while a finger can draw
 * it out, so a drag shows it from its first move. */
const drawer = "id:sessions-drawer";
const drawerOut = (app: App) => app.accessibility(drawer)?.expanded === true;

test("a desktop shows a pairing QR code and its one-use code, and no session yet", async () => {
  const app = await open("./app.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "pair");
  await app.press("label:Command palette >> text:Pair a device…");
  await app.waitFor("label:Pairing QR code");
  await app.waitFor("text:/· \\d{6}$/");
});

test("Add workspace opens the system's folder dialog on a desktop, and adds what it chose", async () => {
  const app = await open("./app.tsx", { ...desktop, modules: folderDialog("/tmp") });
  await app.waitFor("text:No workspaces yet");
  // No sessions yet: nothing to search.
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("role:button[Add workspace] >> nth=0");
  await app.waitFor("label:Collapse tmp");
  expect(app.shows("text:/^Add a workspace on/")).toBe(false);
  expect(app.shows("text:No workspaces yet")).toBe(false);
});

test("a workspace is added from the folder picker's tree where the system's dialog fails, with the dialog on offer", async () => {
  const app = await open("./app.tsx", { ...desktop, modules: folderDialog() });
  await app.press("role:button[Add workspace] >> nth=0");
  await app.waitFor("text:/^Add a workspace on/");
  expect(app.shows("role:button[Browse…]")).toBe(true);
  // The tree opens at the home folder.
  await app.waitFor("label:Folders >> text:Home");
  // A typed path, completed with Tab, reveals its folder in the tree.
  await app.clear("label:Path");
  await app.type("label:Path", "/tm");
  await app.keyboard.press("tab");
  expect(app.value("label:Path")).toBe("/tmp/");
  expect(app.shows("role:button[Add tmp]")).toBe(true);
  // A folder pressed in the tree fills the path; Return there adds it.
  await app.press("label:Folders >> text:/^tmp$/");
  expect(app.value("label:Path")).toBe("/tmp/");
  await app.keyboard.press("down");
  await until(() => app.value("label:Path") !== "/tmp/");
  const added = app.value("label:Path")!.replace(/\/$/, "").split("/").at(-1)!;
  await app.keyboard.press("enter");
  await app.waitFor(`text:${added}`);
  expect(app.shows("text:/^Add a workspace on/")).toBe(false);
});

test("the command palette opens a workspace's draft; macOS's menu bar runs Mod+B once", async () => {
  const app = await open("./app.tsx", { ...desktop, modules: folderDialog("/tmp") });
  await app.press("role:button[Add workspace] >> nth=0");
  await app.waitFor("label:Collapse tmp");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "tmp");
  await app.press("label:Command palette >> text:New session in tmp");
  await app.waitFor("label:Prompt");
  // On macOS the menu bar's item owns Mod+B: one press hides the sidebar (a second run would show it again).
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Hide sidebar", { state: "gone" });
  await app.press("label:Show sidebar");
  await app.waitFor("label:Hide sidebar");
});

test("a session starts without a workspace, listed under No workspace", async () => {
  const app = await open("./app.tsx", desktop);
  await app.press("role:button[Start without a workspace]");
  await app.waitFor("label:Model");
  await app.waitFor("text:No workspace");
});

test("a phone, which runs no agents, pairs from a dialog", async () => {
  const app = await open("./app.tsx", { platform: "ios", network: "live" });
  await app.waitFor("text:Add a machine");
  expect(app.shows("label:Pairing QR code")).toBe(false);
  await app.press("role:button[Add a machine…]");
  expect(app.enabled("role:button[Connect]")).toBe(false);
  await app.type("text:Address (192.168.1.20:7650)", "127.0.0.1:1");
  await app.type("text:Pairing code", "123456");
  await app.press("role:button[Connect]");
  await app.waitFor("text:/refused|connect|error/i", { timeout: 10000 });
});


test("the web build without a token asks for the pairing code of the Koi serving it", async () => {
  const app = await open("./app.tsx", { platform: "web", width: 1100, height: 720 });
  await app.waitFor("text:Pair this browser with Koi");
  expect(app.enabled("role:button[Pair]")).toBe(false);
  await app.type("label:Pairing code", "123456");
  expect(app.enabled("role:button[Pair]")).toBe(true);
});

test("Settings opens in a window of its own from the sidebar's foot and from Mod+comma, and Escape closes it", async () => {
  const app = await open("./app.tsx", desktop);
  await app.press("role:button[Settings]");
  await app.waitFor("text:New sessions");
  // The session stays where it was, beside it.
  expect(app.shows("text:What should we work on?")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("text:New sessions", { state: "gone" });
  await app.keyboard.press("mod+,");
  await app.waitFor("text:New sessions");
});

test("a narrow window is stacked as a phone is: the sidebar is a drawer over the session, which Escape closes", async () => {
  const app = await open("./app.tsx", { platform: "linux", width: 560, height: 600 });
  await app.waitFor("text:What should we work on?");
  expect(drawerOut(app)).toBe(false);
  await app.press("role:button[Sessions] >> nth=0");
  await app.waitUntil(() => drawerOut(app));
  // Stacked, the drawer has no toggle of its own: Escape, Back, its swipe or the page close it.
  expect(app.shows("label:Hide sidebar")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !drawerOut(app));
  // A half-screen tile (757 points) has room for it beside the session.
  await app.setViewport(757, 720);
  await app.waitFor("label:Hide sidebar");
});

test("a phone opens to a new session; its sessions and Settings are in a drawer from the leading edge", async () => {
  const app = await open("./app.tsx", { platform: "android", network: "live" });
  await app.waitFor("role:button[New session] >> nth=0");
  expect(drawerOut(app)).toBe(false);
  await app.press("role:button[Sessions] >> nth=0");
  await app.waitUntil(() => drawerOut(app));
  await app.press("role:button[Settings]");
  await app.waitFor("label:Appearance");
});

test("copying a workspace's path says so in a toast", async () => {
  const app = await open("./app.tsx", { ...desktop, modules: folderDialog("/tmp") });
  await app.press("role:button[Add workspace] >> nth=0");
  await app.rightClick("label:Collapse tmp");
  await app.chooseMenuItem("Copy path");
  await app.waitFor("text:Path copied");
});

test("the sidebar's edge snaps it shut past half its smallest width, and open again as the same drag comes back", async () => {
  const app = await open("./app.tsx", desktop);
  await app.waitFor(sidebarShown);
  const handle = "label:Resize the sidebar";
  await app.touch([{ id: 1, actions: [{ type: "down", target: handle }, { type: "move", position: { x: -200, y: 0 } }] }]);
  expect(app.shows(sidebarShown)).toBe(false);
  await app.touch([{ id: 1, actions: [{ type: "move", position: { x: 400, y: 0 } }, { type: "up" }] }]);
  await app.waitFor(sidebarShown);
});
