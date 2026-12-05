import { expect, open, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";

const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("Settings opens from the sidebar, switches the scheme and the accent, and closes", async () => {
  const app = await open("../../app.tsx", desktop);
  await app.press("label:Settings");
  await app.waitFor("text:New sessions");
  for (const page of ["General", "Appearance", "Keyboard", "Claude Code", "Codex", "Devices", "About"]) expect(app.shows(`label:${page}`)).toBe(true);
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  const saved = () => JSON.parse(app.storage().appearance ?? "{}");
  await app.press("text:Dark");
  await app.waitUntil(() => saved().scheme === "dark");
  await app.press("label:Blue");
  await app.waitUntil(() => saved().accent === "blue");
  // Kept between launches.
  await app.reopen();
  await app.press("label:Settings");
  await app.waitFor("text:Accent");
  expect(saved()).toEqual({ scheme: "dark", accent: "blue" });
  // Escape closes its window once it has the keyboard, as a press in it gives it.
  await app.press("label:Appearance");
  await app.keyboard.press("escape");
  await app.waitFor("text:Accent", { state: "gone" });
});

test("General keeps what Return does and which notifications show", async () => {
  const app = await open("../../app.tsx", desktop);
  await app.press("label:Settings");
  await app.waitFor("text:Send with");
  const saved = () => JSON.parse(app.storage().preferences ?? "{}");
  await app.press("label:Notify when a session finishes");
  await app.waitUntil(() => saved().notifyOn?.finished === false);
  await app.press("text:⌘↩");
  await app.waitUntil(() => saved().sendKey === "mod+enter");
  await app.press("label:Keyboard");
  await app.waitFor("text:Focus the composer");
});

test("a phone lists Settings' pages and pushes each over the list", async () => {
  const app = await open("../../app.tsx", { platform: "ios" });
  await app.press("label:Sessions >> nth=0");
  await app.press("label:Settings");
  // The drawer gone, the list of pages under its large title.
  await app.waitFor("text:No machines yet", { state: "gone" });
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  expect(app.shows("label:Keyboard")).toBe(false);
  await app.press("text:Back");
  await app.waitFor("label:Devices");
});

test("a machine's defaults start the sessions of workspaces that remember nothing", async () => {
  const host = createHost("test", echoHarnesses);
  await host.setDefaults({ agent: "codex", agents: { codex: { model: "gpt-x", permissionMode: "plan" } } });
  const fresh = await host.workspaceDefaults("/fresh");
  expect(fresh.agent).toBe("codex");
  expect(fresh.agents.codex).toEqual({ model: "gpt-x", permissionMode: "plan" });
  expect((await host.defaults()).lastUsed).toBe(false);
  // A workspace whose session used Claude Code remembers it, over the machine's.
  const id = await host.createSession("/used");
  await host.setAgent(id, "claude-code");
  expect((await host.workspaceDefaults("/used")).agent).toBe("claude-code");
  expect((await host.workspaceDefaults("/other")).agent).toBe("codex");
  // An unknown mode is not kept; null gives back the last used agent and the agent's own model.
  await host.setDefaults({ agent: null, agents: { codex: { model: null, permissionMode: "nope" } } });
  const back = await host.defaults();
  expect(back.lastUsed).toBe(true);
  expect(back.agents.codex).toEqual({ model: undefined, permissionMode: "plan" });
});

test("Settings' window is titled with its page, leaves closing to the desktop (its own bar, or a tiling one's keys) and Escape", async () => {
  const app = await open("../../app.tsx", { platform: "linux", width: 1100, height: 760 });
  await app.press("label:Settings");
  await app.waitFor("text:New sessions");
  await app.waitUntil(() => app.window("settings").state()?.visible === true);
  // Never so narrow that its pages collapse to icons.
  expect(app.window("settings").state()?.contentBounds.size.width).toBeGreaterThanOrEqual(640);
  await app.press("label:Appearance");
  await app.waitFor("role:header[Appearance]");
  expect(app.shows("label:Close settings")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.window("settings").state() === null);
});
