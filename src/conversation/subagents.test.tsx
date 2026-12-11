import { expect, open, test } from "nsh/test";

// The echo agent's `/agents` starts Claude's subagent (its messages through the real adapter's mapping), whose
// command waits for approval, and Codex's spawned agent.
test("a subagent's row opens its panel, never its steps inline, and keeps Claude's raw command result visible", async () => {
  const app = await open("./subagents.preview.tsx", { platform: "macos", width: 1400, height: 1200 });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", "/agents");
  await app.press("role:button[Send]");
  // The subagent's command asks in the conversation, as the main agent's would.
  await app.waitFor("role:button[Allow]");
  expect(app.shows("text:curl localhost:3000/api/login")).toBe(true);
  // Its steps are not the main agent's: its call is a line with its steps.
  expect(app.shows("text:The form posts to")).toBe(false);
  expect(app.shows("label:Subagents")).toBe(false);
  // The reply's agents are one closed row; open, an agent's row opens its panel with its task, its steps (paths from
  // the workspace), and its words. Its steps never show in the conversation, and its row says no time of its own.
  expect(app.shows("role:button[Agent Find the login bug]")).toBe(false);
  await app.press("text:2 agents");
  await app.press("role:button[Agent Find the login bug]");
  await app.waitFor("label:Subagent panel");
  expect(app.accessibility("role:button[Agent Find the login bug]")?.expanded).toBeUndefined();
  await app.waitFor("text:Find where the login form posts, and why it fails.");
  expect(app.count("role:button[Read src/login.ts]")).toBe(1);
  expect(app.shows("label:Subagent panel >> role:button[Read src/login.ts]")).toBe(true);
  expect(app.shows("text:The form posts to /api/login.")).toBe(true);
  await app.press("role:button[Allow] >> nth=0");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  // The turn ended: its activity stays in order in the conversation, and its subagent panel keeps the report.
  await app.waitFor("text:The login API answers 401: the token is not sent.");
  // The time is the reply's row's alone.
  await app.waitFor("role:button[/^2 agents, /] >> text:/ · \\d+s$/");
  expect(app.shows("role:button[Agent Find the login bug] >> text:/\\d+s$/")).toBe(false);
  await app.press("label:Subagent panel >> role:button[curl localhost:3000/api/login]");
  await app.waitFor("label:Subagent panel >> text:/^401$/");
  // A file's path in its row opens it beside the conversation.
  await app.press("label:Subagent panel >> text:src/login.ts");
  await app.waitFor("label:Subagent panel", { state: "gone" });
});

test("Android expands a Claude tool group and shows command output without empty disclosures", async () => {
  const app = await open("../panels/dock.preview.tsx", {
    platform: "android", width: 432, height: 1000, storage: { preferences: '{"expandTools":false}' },
  });
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "/agents");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.press("text:2 agents");
  await app.press("role:button[Agent Find the login bug]");
  const panel = "label:Panels";
  await app.press(`${panel} >> role:button[Allow]`);
  const group = `${panel} >> role:button[Ran 3 commands]`;
  const command = `${panel} >> role:button[check parser]`;
  await app.waitFor(group);
  expect(app.shows(command)).toBe(false);
  await app.press(group);
  await app.waitFor(command);
  expect(app.layout(command)?.height ?? 0).toBeGreaterThan(0);
  expect(app.enabled(`${panel} >> role:button[true]`)).toBe(false);
  await app.press(command);
  const output = `${panel} >> text:Parser ready`;
  await app.waitFor(output);
  expect(app.layout(output)?.height ?? 0).toBeGreaterThan(0);
  await app.press(group);
  await app.waitFor(command, { state: "gone" });
  await app.press(group);
  await app.waitFor(output);
  await app.press(`${panel} >> role:button[Read src/login.ts]`);
  const excerpt = `${panel} >> text:export function login() {}`;
  await app.waitFor(excerpt);
  expect(app.layout(excerpt)?.height ?? 0).toBeGreaterThan(0);
  expect(app.shows(`${panel} >> text:src/login.ts`)).toBe(true);
});

test("a Codex subagent opens through the Android panel and shows its report once", async () => {
  const app = await open("../panels/dock.preview.tsx", { platform: "android", width: 432, height: 1000 });
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "/agents");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.press("text:2 agents");
  await app.press("role:button[Agent tester]");
  await app.waitFor("role:toolbar[Panel] >> text:Subagent");
  await app.waitFor("label:Panels >> text:Check the tests");
  await app.waitFor("label:Panels >> text:All tests pass.");
  expect(app.count("label:Panels >> text:All tests pass.")).toBe(1);
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.waitFor("role:button[Allow]");
});

test("a subagent from a paged-in reply opens with its task and report", async () => {
  const app = await open("./subagents.preview.tsx", {
    platform: "macos", width: 1280, height: 900, storage: { "subagent-history": "true" },
  });
  await app.waitFor("text:Recent message");
  // The window reads the page before it by itself.
  // One agent's row is named by it, and opens its panel.
  await app.press("role:button[Agent Archive reviewer]");
  await app.waitFor("label:Subagent panel >> text:Check the archived file");
  await app.waitFor("label:Subagent panel >> text:The archived file is valid.");
});
