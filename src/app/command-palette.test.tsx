import { expect, open, test } from "nsh/test";
import { until } from "../sync/testing";
import { desktop } from "../forms";

const palette = "label:Command palette";

/** The app on a desktop with /tmp added as a workspace: the system's folder dialog (a stand-in) chooses it. */
async function withWorkspace() {
  const app = await open("../../app.tsx", { ...desktop.macos, modules: { "koi-folder-picker": { "FolderPicker.pick": () => "/tmp" } } });
  await app.press("role:button[Add workspace] >> nth=0");
  await app.waitFor("text:tmp");
  return app;
}

test("Mod+K toggles the palette, which lists workspaces and commands with their shortcuts", async () => {
  const app = await withWorkspace();
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:New session in tmp`);
  expect(app.shows(`${palette} >> text:Toggle sidebar`)).toBe(true);
  expect(app.shows(`${palette} >> text:⌘B`)).toBe(true);
  expect(app.shows(`${palette} >> text:Workspaces`)).toBe(true);
  await app.keyboard.press("mod+k");
  await until(() => !app.shows(palette));
});

test("the query filters the rows, and Return runs the first match", async () => {
  const app = await open("../../app.tsx", desktop.macos);
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "toggle side");
  await app.waitFor(`${palette} >> text:Toggle sidebar`);
  expect(app.shows(`${palette} >> text:Next session`)).toBe(false);
  await app.keyboard.press("enter");
  await until(() => !app.shows(palette));
  await app.waitFor("label:Show sidebar");
});

test("Mod+Shift+P opens on the commands alone, and a query that matches nothing says so", async () => {
  const app = await withWorkspace();
  await app.keyboard.press("mod+shift+p");
  await app.waitFor(`${palette} >> text:New session without a workspace`);
  expect(app.shows(`${palette} >> text:New session in tmp`)).toBe(false);
  await app.type("label:Search commands", "zzqx");
  await app.waitFor(`${palette} >> text:No matches`);
  await app.keyboard.press("escape"); // clears the query
  await app.keyboard.press("escape"); // closes
  await until(() => !app.shows(palette));
});

test("every New session opens the draft: the palette's workspace row and Mod+N make no session until a prompt is sent", async () => {
  const app = await withWorkspace();
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "new session in tmp");
  await app.keyboard.press("enter");
  await until(() => !app.shows(palette));
  await app.waitFor("label:Prompt");
  expect(app.shows("text:now")).toBe(false);
  await app.keyboard.press("mod+n");
  await app.waitFor("label:Prompt");
  expect(app.shows("text:now")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:Workspaces`);
  expect(app.shows(`${palette} >> text:Sessions`)).toBe(false);
});

// The echo agent's host (bills nothing): the session shown is the palette's current one.
const preview = "./command-palette.preview.tsx";

test("Switch harness opens a searchable list and confirms the cache change", async () => {
  const app = await open(preview, desktop.macos);
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "switch harness");
  await app.keyboard.press("enter");
  await app.waitFor(`${palette} >> role:option[Codex]`);
  await app.type("label:Search commands", "codex");
  expect(app.shows(`${palette} >> role:option[OpenCode]`)).toBe(false);
  app.onDialog(() => "Switch harness");
  await app.keyboard.press("enter");
  expect(app.dialogs().at(-1)).toMatchObject({ title: "Switch harness?" });
  await app.waitFor("role:button[Model] >> text:GPT-6.2-Sol");
});

test("the current session's commands, its permission modes as a list of their own, and commands used lately first", async () => {
  const app = await open(preview, desktop.macos);
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: Hello");
  // The command asking to run shows in full before it is allowed: a short one is its row's title.
  expect(app.shows("text:Needs approval")).toBe(true);
  expect(app.shows("text:/^ls$/")).toBe(true);
  // Mod+N opens a draft beside it, in its workspace, and makes no session.
  await app.keyboard.press("mod+n");
  await app.waitFor("label:Prompt");
  expect(app.shows("text:echo: Hello")).toBe(false);
  await app.press("text:Hello >> nth=0");
  await app.waitFor("text:echo: Hello");
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:Current session`);
  expect(app.shows(`${palette} >> text:Copy workspace path`)).toBe(true);
  expect(app.shows(`${palette} >> text:Share transcript`)).toBe(true);
  expect(app.shows(`${palette} >> text:Delete session…`)).toBe(true);
  await app.type("label:Search commands", "permission mode");
  await app.keyboard.press("enter");
  await app.waitFor(`${palette} >> text:Accept edits`);
  await app.keyboard.press("escape");
  await app.waitFor(`${palette} >> text:Current session`);
  await app.keyboard.press("escape");
  await until(() => !app.shows(palette));
  // A command used is listed first next time.
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "toggle sidebar");
  await app.keyboard.press("enter");
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:Recently used`);
});

test("in a browser the commands Alt's keystrokes, the browser keeping Mod+N and Mod+B; Mod+K stays", async () => {
  const app = await open(preview, { platform: "web", width: 1100, height: 720 });
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "toggle sidebar");
  await app.waitFor(`${palette} >> text:Toggle sidebar`);
  expect(app.shows(`${palette} >> label:/Alt\\+B|⌥B/`)).toBe(true);
  expect(app.shows(`${palette} >> label:/Ctrl\\+B|⌘B/`)).toBe(false);
});

test("on Windows an approval's primary action comes first", async () => {
  const app = await open(preview, { platform: "windows", width: 1100, height: 720 });
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  expect(app.layout("role:button[Allow]")?.x ?? Infinity).toBeLessThan(app.layout("role:button[Deny]")?.x ?? 0);
});
