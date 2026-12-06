import { expect, open, test } from "nsh/test";

// The echo agent's `/agents` starts Claude's subagent (its messages through the real adapter's mapping), whose
// command waits for approval, and Codex's spawned agent.
test("subagents show over the composer, ask for approval in the conversation, and open into their panel", async () => {
  const app = await open("./subagents.preview.tsx", { platform: "macos", width: 1400, height: 1200 });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", "/agents");
  await app.press("role:button[Send]");
  // A chip each while the turn runs: Claude's waits on its command, Codex's is done.
  await app.waitFor("label:Find the login bug: Running…");
  await app.waitFor("label:tester: Done");
  // Resting on a chip shows its last steps as they come.
  await app.hover("label:Find the login bug: Running…");
  await app.waitFor("label:Last steps");
  // The subagent's command asks in the conversation, as the main agent's would.
  await app.waitFor("role:button[Allow]");
  expect(app.shows("text:curl localhost:3000/api/login")).toBe(true);
  // Its steps are not the main agent's: its call is a line with its steps.
  expect(app.shows("text:The form posts to")).toBe(false);
  expect(app.shows("role:button[Open Find the login bug]")).toBe(true);
  // Pressing its chip opens its panel: its task, its steps (paths from the workspace), its words.
  await app.press("label:Find the login bug: Running…");
  await app.waitFor("label:Subagent panel");
  await app.waitFor("text:Find where the login form posts, and why it fails.");
  expect(app.shows("text:Read src/login.ts")).toBe(true);
  expect(app.shows("text:The form posts to /api/login.")).toBe(true);
  await app.press("role:button[Allow] >> nth=0");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  // The turn ended: no chips; its finished calls fold into its summary, where each says how its run went, the panel its report.
  expect(app.shows("label:Subagents")).toBe(false);
  await app.press("role:button[/^Worked/]");
  await app.waitFor("text:The login API answers 401: the token is not sent.");
  expect(app.texts().some((text) => /^Done · 2 steps/.test(text))).toBe(true);
  // Resting on a file's row shows its full path, and Open opens it beside the conversation.
  await app.hover("role:button[Read src/login.ts]");
  await app.waitFor("text:/^\\/work\\/src\\/login\\.ts$/");
  await app.press("role:button[Open]");
  await app.waitFor("label:Subagent panel", { state: "gone" });
});
