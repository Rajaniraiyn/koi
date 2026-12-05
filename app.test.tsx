import { expect, open, test } from "nsh/test";
import { until } from "./src/sync/testing";

const desktop = { platform: "macos", width: 1100, height: 720 } as const;

test("a desktop shows a pairing QR code and its one-use code, and no session yet", async () => {
  const app = await open("./app.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "pair");
  await app.press("label:Command palette >> text:Pair a device…");
  await app.waitFor("label:Pairing QR code");
  await app.waitFor("text:/· \\d{6}$/");
});

test("a workspace is added from the folder picker's tree, with the system's dialog on offer", async () => {
  const app = await open("./app.tsx", desktop);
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

test("the command palette starts a session in a workspace", async () => {
  const app = await open("./app.tsx", desktop);
  await app.press("role:button[Add workspace] >> nth=0");
  await app.clear("label:Path");
  await app.type("label:Path", "/tmp");
  await app.submit("label:Path");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "tmp");
  await app.press("label:Command palette >> text:New session in tmp");
  await app.waitFor("label:Model");
  // Its shortcuts: another session in its workspace, then back to the first.
  await app.keyboard.press("mod+n");
  await until(() => app.count("text:now") === 2);
  await app.keyboard.press("mod+shift+]");
  await app.keyboard.press("mod+b");
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("label:Show sidebar");
  await app.waitFor("label:Search sessions");
});

test("a session starts without a workspace, listed under No workspace", async () => {
  const app = await open("./app.tsx", desktop);
  await app.press("role:button[Start without a workspace]");
  await app.waitFor("label:Model");
  await app.waitFor("text:No workspace");
});

test("a phone, which runs no agents, pairs from a dialog", async () => {
  const app = await open("./app.tsx", { platform: "ios", network: "live" });
  await app.waitFor("text:Connect to a machine");
  expect(app.shows("label:Pairing QR code")).toBe(false);
  await app.press("role:button[Connect to a machine…]");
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

test("a narrow window collapses the sidebar, which Mod+B lays over the session as a drawer", async () => {
  const app = await open("./app.tsx", { platform: "macos", width: 700, height: 600 });
  await app.waitFor("text:What should we work on?");
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("label:Show sidebar");
  await app.waitFor("label:Search sessions");
  await app.keyboard.press("escape");
  await app.waitFor("label:Search sessions", { state: "gone" });
  // Wide again, it is back beside the session.
  await app.setViewport(1100, 720);
  await app.waitFor("label:Search sessions");
});

test("a phone opens to a new session; its sessions and Settings are in a drawer from the leading edge", async () => {
  const app = await open("./app.tsx", { platform: "android", network: "live" });
  await app.waitFor("role:button[New session] >> nth=0");
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.press("role:button[Sessions] >> nth=0");
  await app.waitFor("label:Search sessions");
  await app.press("role:button[Settings]");
  await app.waitFor("label:Appearance");
});

test("copying a workspace's path says so in a toast", async () => {
  const app = await open("./app.tsx", desktop);
  await app.press("role:button[Add workspace] >> nth=0");
  await app.clear("label:Path");
  await app.type("label:Path", "/tmp");
  await app.submit("label:Path");
  await app.rightClick("label:Collapse tmp");
  await app.chooseMenuItem("Copy path");
  await app.waitFor("text:Path copied");
});

test("the sidebar's edge snaps it shut past half its smallest width, and open again as the same drag comes back", async () => {
  const app = await open("./app.tsx", desktop);
  await app.waitFor("label:Search sessions");
  const handle = "label:Resize the sidebar";
  await app.touch([{ id: 1, actions: [{ type: "down", target: handle }, { type: "move", position: { x: -200, y: 0 } }] }]);
  expect(app.shows("label:Search sessions")).toBe(false);
  await app.touch([{ id: 1, actions: [{ type: "move", position: { x: 400, y: 0 } }, { type: "up" }] }]);
  await app.waitFor("label:Search sessions");
});
