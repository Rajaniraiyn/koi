// The launcher: what an empty dock offers to open, truthfully, as a grid or a list.
import { expect, open, test } from "nsh/test";
import type { AgentMessage } from "../host/messages";
import { recentFiles } from "./launcher";

const app = () => open("./launcher.preview.tsx", { platform: "linux", width: 1200, height: 800 });

test("the panels it offers open; Changes and Terminal with their shortcuts; without a session no plan or subagents", async () => {
  const shown = await app();
  for (const title of ["Changes", "Files", "Terminal", "Browser"]) await shown.waitFor(`id:wide >> role:button[${title}]`);
  expect(shown.shows("id:wide >> text:Ctrl+D")).toBe(true);
  await shown.press("id:wide >> role:button[Files]");
  await shown.waitFor('text:Opened: {"kind":"files"}');
  await shown.press("id:narrow >> role:button[Terminal]");
  await shown.waitFor('text:Opened: {"kind":"terminal"}');
  expect(shown.shows("id:wide >> role:button[Plan]")).toBe(false);
  expect(shown.shows("id:wide >> text:Subagents")).toBe(false);
});

test("wide it is a grid, narrow a list", async () => {
  const shown = await app();
  await shown.waitFor("id:wide >> role:button[Changes]");
  const changes = shown.layout("id:wide >> role:button[Changes]");
  const files = shown.layout("id:wide >> role:button[Files]");
  expect(files?.y).toBe(changes?.y);
  const narrowChanges = shown.layout("id:narrow >> role:button[Changes]");
  const narrowFiles = shown.layout("id:narrow >> role:button[Files]");
  expect(narrowFiles?.y ?? 0).toBeGreaterThan(narrowChanges?.y ?? 0);
});

test("Browser asks for an address in place and opens it", async () => {
  const shown = await app();
  await shown.press("id:wide >> role:button[Browser]");
  await shown.type("id:wide >> label:Address", "localhost:5173");
  await shown.keyboard.press("enter");
  await shown.waitFor('text:Opened: {"kind":"browser","url":"localhost:5173"}');
});

test("the session's plan, subagents and the files its tools touched show once the agent made them", async () => {
  const shown = await app();
  await shown.press("role:button[Tools]");
  await shown.waitFor("id:wide >> role:button[Plan]");
  await shown.waitFor("id:wide >> text:Recent files");
  await shown.press("id:wide >> role:button[a.ts, src]");
  await shown.waitFor('text:Opened: {"kind":"file","path":"/work/src/a.ts"}');
  await shown.press("role:button[Agents]");
  await shown.waitFor("id:wide >> text:Subagents");
  // The workspace alone, without a session, still offers none of them.
  expect(shown.shows("id:narrow >> text:Subagents")).toBe(false);
});

test("the arrows move between the tiles", async () => {
  const shown = await app();
  await shown.waitFor("id:wide >> role:button[Changes]");
  // Tab past the preview's two buttons to Changes, Right to Files, Return presses it.
  for (let step = 0; step < 3; step++) await shown.keyboard.press("tab");
  await shown.keyboard.press("right");
  await shown.keyboard.press("enter");
  await shown.waitFor('text:Opened: {"kind":"files"}');
});

test("the files a session's tools touched, newest first, each once, edits marked", () => {
  const call = (type: string, input: object) => ({ type, toolCallId: type, state: "output-available", input, output: {} });
  const messages = [
    { id: "1", role: "assistant", parts: [call("tool-read", { file_path: "/work/a.ts" }), call("tool-edit", { file_path: "b.ts", old_string: "x", new_string: "y" })] },
    { id: "2", role: "assistant", parts: [call("tool-read", { file_path: "/work/b.ts" })] },
  ] as unknown as AgentMessage[];
  expect(recentFiles(messages, "/work")).toEqual([
    { path: "/work/b.ts", changed: true },
    { path: "/work/a.ts", changed: false },
  ]);
});
