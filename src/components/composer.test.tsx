// The composer's rich text: `/` and `@` lists, chips, its keys.
import { expect, open, test } from "nsh/test";

const openComposer = async () => {
  const app = await open("./composer.preview.tsx", { platform: "macos", width: 760, height: 900 });
  await app.waitFor("label:Mentions >> label:Prompt");
  return app;
};

test("/ lists the agent's commands, skills and built-ins, filtered as one types, and Return takes one", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "/");
  await app.waitFor("label:Commands >> label:Command /review");
  // It floats along the card, as wide as it, never past its left edge.
  const card = app.layout("label:Mentions");
  const list = app.layout("label:Commands");
  expect([list?.x, list?.width]).toEqual([card?.x, card?.width]);
  expect(app.shows("text:Review the changes")).toBe(true);
  expect(app.shows("text:[focus]")).toBe(true);
  expect(app.shows("label:Skill /pdf")).toBe(true);
  // Subagents are mentioned with @, not run with /.
  expect(app.shows("label:Commands >> text:/code-reviewer")).toBe(false);
  await app.type("label:Mentions >> label:Prompt", "cmp");
  await app.waitFor("label:Command /review", { state: "gone" });
  await app.keyboard.press("enter");
  await app.waitFor("text:Draft: /compact ");
  expect(app.shows("label:Commands")).toBe(false);
});

test("@ lists subagents and files with their folders; a file taken is a chip, sent as each agent reads it", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "look at @comp");
  await app.waitFor("label:Files and subagents >> label:File composer.tsx");
  expect(app.shows("text:src/components")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitFor("label:File src/components/composer.tsx");
  await app.waitFor("text:Draft: look at @src/components/composer.tsx ");
  // Down moves in the list; a path with a space is quoted.
  await app.type("label:Mentions >> label:Prompt", "and @read");
  await app.waitFor("label:File read me.md");
  await app.press("label:File read me.md");
  await app.waitFor('text:Draft: look at @src/components/composer.tsx and @"docs/read me.md" ');
  await app.keyboard.press("enter");
  await app.waitFor('text:Sent: send | claude: look at @src/components/composer.tsx and @"docs/read me.md"  | codex: look at src/components/composer.tsx and "docs/read me.md" ');
});

test("a chip is deleted as one character, and a subagent is mentioned as @agent-name", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "@code");
  await app.waitFor("label:Subagent code-reviewer");
  await app.keyboard.press("tab");
  await app.waitFor("text:Draft: @agent-code-reviewer ");
  await app.keyboard.press("backspace");
  await app.keyboard.press("backspace");
  await app.waitFor("text:Draft: ");
  expect(app.shows("label:Subagent code-reviewer")).toBe(false);
});

test("Escape closes a list, and Return then sends; with nothing matching Return sends too", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "hi @src");
  await app.waitFor("label:Files and subagents");
  await app.keyboard.press("escape");
  await app.waitFor("label:Files and subagents", { state: "gone" });
  await app.keyboard.press("enter");
  await app.waitFor("text:Sent: send | claude: hi @src | codex: hi @src");
  await app.type("label:Mentions >> label:Prompt", "mail @zzzz");
  await app.keyboard.press("enter");
  await app.waitFor("text:Sent: send | claude: mail @zzzz | codex: mail @zzzz");
});

test("Up at the start recalls the prompts sent before, Down walks back; Shift+Return breaks the line", async () => {
  const app = await openComposer();
  // Mod+L focuses it with the caret at the end: of nothing, so at the start too.
  await app.keyboard.press("mod+l");
  await app.keyboard.press("up");
  await app.waitFor("text:Draft: second prompt");
  await app.keyboard.press("up");
  await app.waitFor("text:Draft: first prompt");
  // Down walks back from the end of the text.
  await app.keyboard.press("end");
  await app.keyboard.press("down");
  await app.waitFor("text:Draft: second prompt");
  await app.keyboard.press("shift+enter");
  await app.type("label:Mentions >> label:Prompt", "more");
  await app.waitFor("text:Draft: second prompt\nmore");
});

test("while the agent works Return follows up as Settings says and Alt+Return does the other, as Send's tooltip says", async () => {
  const app = await openComposer();
  await app.type("label:Wide >> label:Prompt", "also check the tests");
  await app.hover("label:Wide >> role:button[Steer the running turn]");
  await app.waitFor("text:⌥↩ queues it for when the turn ends");
  await app.keyboard.press("alt+enter");
  await app.waitFor("text:Wide sent: queue");
  await app.type("label:Wide >> label:Prompt", "and the docs");
  await app.keyboard.press("enter");
  await app.waitFor("text:Wide sent: send");
});

test("the app's chords work while the composer has the focus, and only then over another editor's keys", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "hi");
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Mod+K pressed 1");
  // Another editor, as a terminal's shell, keeps its own keys: the chord is bound over the composer alone.
  await app.type("label:Notes", "x");
  await app.keyboard.press("mod+k");
  expect(app.shows("text:Mod+K pressed 1")).toBe(true);
  await app.type("label:Mentions >> label:Prompt", "!");
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Mod+K pressed 2");
});
