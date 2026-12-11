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
  // It floats at the caret, at a completion's width rather than the card's: above it when docked, but this card is at
  // the window's top, so it flips below the caret's line, over the card.
  const card = app.layout("label:Mentions");
  const list = app.layout("label:Commands");
  expect(list?.width).toBe(400);
  expect(list?.x).toBeGreaterThan(card?.x ?? 0);
  expect(list?.y).toBeGreaterThan((card?.y ?? 0) + 16);
  expect(list?.y).toBeLessThan((card?.y ?? 0) + 64);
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

test("/ after a word lists the commands too; one taken is marked inline, its arguments hinted until one is typed", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "please /rev");
  await app.waitFor("label:Commands >> label:Command /review");
  await app.keyboard.press("enter");
  await app.waitFor("text:Draft: please /review ");
  await app.waitFor("label:Commands", { state: "gone" });
  // The hint is drawn after the text, on its line, not part of it: at the caret, past "please /review ".
  await app.waitFor("label:Mentions >> text:[focus]");
  const line = app.layout("label:Mentions >> text:please /review ");
  const hint = app.layout("label:Mentions >> text:[focus]");
  expect(hint?.x).toBeGreaterThan((line?.x ?? 0) + 80);
  expect(hint?.y).toBe(line?.y);
  await app.type("label:Mentions >> label:Prompt", "auth");
  await app.waitFor("text:Draft: please /review auth");
  await app.waitFor("label:Mentions >> text:[focus]", { state: "gone" });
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
  // Focused with nothing in it, the caret is at the start (Mod+L focuses the newest composer, another one here).
  await app.type("label:Mentions >> label:Prompt", "");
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

// The sidebar sliding in narrows the composer across its compact width while the user types: the text area is the same
// view throughout, so it keeps the focus and every key, and the keymap is not unbound and bound again around it.
test("crossing its compact width, the composer keeps its text area, its focus and the keys typed into it", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "wide");
  await app.setViewport(420, 900);
  await app.waitUntil(() => (app.layout("label:Mentions")?.width ?? 0) < 420);
  await app.keyboard.press("n");
  await app.waitFor("text:Draft: widen");
  await app.setViewport(760, 900);
  await app.keyboard.press("s");
  await app.waitFor("text:Draft: widens");
});

test("Down keeps the highlighted row in view as it moves past the list's end", async () => {
  const app = await openComposer();
  await app.type("label:Mentions >> label:Prompt", "@note");
  await app.waitFor("label:File note-12.md");
  for (let step = 0; step < 11; step++) await app.keyboard.press("down");
  await app.waitUntil(() => app.accessibility("label:File note-12.md")?.selected === true);
  const list = app.layout("label:Files and subagents");
  const row = app.layout("label:File note-12.md");
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual((list?.y ?? 0) + (list?.height ?? 0));
});

test("a list with nothing to take says why, quietly, and Return still breaks no flow: no commands, a search that failed", async () => {
  const app = await open("./composer.preview.tsx", { platform: "macos", width: 760, height: 1100 });
  await app.waitFor("label:Troubled >> label:Prompt");
  await app.type("label:Troubled >> label:Prompt", "/");
  await app.waitFor("text:No commands from Codex");
  await app.keyboard.press("backspace");
  await app.type("label:Troubled >> label:Prompt", "see @src");
  await app.waitFor("text:Couldn't search files: The home folder and the file system's root are too large to search");
  // A narrow draft's list is part of its card, under the text: within the card's bounds.
  const card = app.layout("label:Troubled");
  const list = app.layout("label:Files and subagents");
  expect(list?.width).toBeLessThanOrEqual(card?.width ?? 0);
  expect(list?.y).toBeGreaterThan(card?.y ?? 0);
  expect((list?.y ?? 0) + (list?.height ?? 0)).toBeLessThanOrEqual((card?.y ?? 0) + (card?.height ?? 0));
});

// Headless, `type` and `keyboard` send a hardware keyboard's keys (nsh 0.9's `inputModality` reads them as such, and no
// soft keyboard rises), so a finger's session here pastes its text: a soft keyboard's Return is not reachable headless.
test("on a touch screen the list is a band over the text with rows to tap, none highlighted", async () => {
  const app = await open("./composer.preview.tsx", { platform: "android", width: 760, height: 900 });
  await app.waitFor("label:Mentions >> label:Prompt");
  await app.press("label:Mentions >> label:Prompt");
  await app.paste("label:Mentions >> label:Prompt", { text: "see @code" });
  await app.waitFor("label:Files and subagents >> label:Subagent code-reviewer");
  // Part of the docked card, over the text (the keyboard is under it), not a popover at the caret.
  const card = app.layout("label:Mentions >> label:Prompt");
  const list = app.layout("label:Files and subagents");
  const row = app.layout("label:Subagent code-reviewer");
  expect((list?.y ?? 0) + (list?.height ?? 0)).toBeLessThanOrEqual(card?.y ?? 0);
  expect(row?.height).toBeGreaterThanOrEqual(44);
  expect(app.accessibility("label:Subagent code-reviewer")?.selected).toBe(false);
  await app.press("label:Subagent code-reviewer");
  await app.waitFor("text:Draft: see @agent-code-reviewer ");
  // One Backspace takes the space, the next the whole chip.
  await app.keyboard.press("backspace");
  await app.keyboard.press("backspace");
  await app.waitFor("text:Draft: see ");
});

test("in a compact room the composer rests as a pill and grows into a card while in use; a press on its chips keeps it one", async () => {
  const app = await open("./composer.preview.tsx", { platform: "android", width: 760, height: 900 });
  await app.waitFor("label:Narrow >> label:Prompt");
  const rest = app.layout("label:Narrow")?.height ?? 0;
  // At rest: one row of attach, the placeholder, mic and stop or send; the chips wait for the card.
  expect(app.shows("label:Narrow >> role:button[Model]")).toBe(false);
  expect(app.shows("label:Narrow >> role:button[Stop]")).toBe(true);
  // The round button sits in its pill's end concentrically: as far from the end as from the top.
  const fromEnd = () => {
    const card = app.layout("label:Narrow");
    const stop = app.layout("label:Narrow >> role:button[Stop]");
    return (card?.x ?? 0) + (card?.width ?? 0) - (stop?.x ?? 0) - (stop?.width ?? 0);
  };
  const atRest = fromEnd();
  expect(atRest).toBeGreaterThan(4);
  expect((app.layout("label:Narrow >> role:button[Stop]")?.y ?? 0) - (app.layout("label:Narrow")?.y ?? 0)).toBe(atRest);
  // A press anywhere on the pill focuses its text, and it grows into the card with the chips under the text.
  await app.press("label:Narrow >> label:Prompt");
  await app.waitFor("label:Narrow >> role:button[Model]");
  expect(app.layout("label:Narrow")?.height ?? 0).toBeGreaterThan(rest);
  // The card keeps the pill's radius, so the button keeps its place against the end.
  expect(fromEnd()).toBe(atRest);
  // A chip pressed takes the focus from the text, and the card stays for its sheet.
  await app.press("label:Narrow >> role:button[Model]");
  await app.waitFor("label:Models");
  expect(app.shows("label:Narrow >> role:button[Model]")).toBe(true);
});

test("pill to card moves attach and Stop with the edge they stand on: one row with the text, then the row under it", async () => {
  const app = await open("./composer.preview.tsx", { platform: "android", width: 760, height: 900 });
  await app.waitFor("label:Narrow >> label:Prompt");
  const attach = "label:Narrow >> role:button[Attach files]";
  const stop = "label:Narrow >> role:button[Stop]";
  const centre = (box: { y: number; height: number }) => box.y + box.height / 2;
  // Attach and Stop share a row, the text's in the pill and the one under it in the card, attach at the leading end.
  const place = () => {
    const [a, s, text, model] = [app.layout(attach), app.layout(stop), app.layout("label:Narrow >> label:Prompt"), app.layout("label:Narrow >> role:button[Model]")];
    if (!a || !s || !text) throw new Error("no layout");
    expect(Math.abs(centre(a) - centre(s))).toBeLessThan(1);
    expect(a.x < text.x && text.x < s.x).toBe(true);
    return { row: centre(s), text, model, ends: [a.x, s.x] };
  };
  const pill = place();
  expect(pill.model ?? undefined).toBeUndefined();
  // The text's line stands in the controls' row (its first line, laid out in a text area of a control's height).
  expect(Math.abs(centre(pill.text) - pill.row)).toBeLessThan(8);
  await app.press("label:Narrow >> label:Prompt");
  await app.waitFor("label:Narrow >> role:button[Model]");
  const card = place();
  expect(card.row).toBeGreaterThan(card.text.y + card.text.height);
  // The chips sit between them on the card's bottom row.
  if (!card.model) throw new Error("no chips");
  expect(Math.abs(centre(card.model) - card.row)).toBeLessThan(1);
  expect(card.ends[0] < card.model.x && card.model.x < card.ends[1]).toBe(true);
});

test("with nothing to send the mic takes Send's slot; the first word brings Send into it and the mic beside it", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android", width: 390, height: 844 });
  await app.waitFor("label:Prompt");
  expect(app.shows("role:button[Send]")).toBe(false);
  const mic = app.layout("role:button[Dictate]");
  await app.press("label:Prompt");
  await app.waitFor("role:button[Model]");
  const slot = app.layout("role:button[Dictate]");
  await app.type("label:Prompt", "hi");
  await app.waitFor("role:button[Send]");
  const send = app.layout("role:button[Send]");
  if (!mic || !slot || !send) throw new Error("no layout");
  // The slot is the pill's end and the card's corner alike, and Send's circle is centred where the mic was.
  expect(slot.x + slot.width / 2).toBe(mic.x + mic.width / 2);
  expect(send.x + send.width / 2).toBe(slot.x + slot.width / 2);
  expect(send.y + send.height / 2).toBe(slot.y + slot.height / 2);
  // The mic stays, beside Send, to add to the text by voice.
  expect(app.shows("role:button[Dictate]")).toBe(true);
});

test("while the agent works one round button: Stop with nothing typed, Send to steer once there is text", async () => {
  const app = await openComposer();
  expect(app.shows("label:Wide >> role:button[Stop]")).toBe(true);
  expect(app.shows("label:Wide >> role:button[Steer the running turn]")).toBe(false);
  await app.type("label:Wide >> label:Prompt", "also");
  await app.waitFor("label:Wide >> role:button[Steer the running turn]");
  expect(app.shows("label:Wide >> role:button[Stop]")).toBe(false);
});

test("a long draft grows the text to a limit, then scrolls inside it, above the controls", async () => {
  const app = await open("./composer.preview.tsx", { platform: "android", width: 760, height: 1100 });
  await app.waitFor("label:Narrow >> label:Prompt");
  await app.type("label:Narrow >> label:Prompt", Array.from({ length: 30 }, (_, at) => `line ${at}`).join("\n"));
  await app.waitFor("label:Narrow >> role:button[Model]");
  const text = app.layout("label:Narrow >> label:Prompt");
  const model = app.layout("label:Narrow >> role:button[Model]");
  expect(text?.height).toBeLessThanOrEqual(224);
  expect((text?.y ?? 0) + (text?.height ?? 0)).toBeLessThanOrEqual(model?.y ?? 0);
});

// Content/state: a placeholder is a hint, one line at any width: on a phone's pill the field is about 170 points across.
test("every placeholder is one line in a phone's field, in each state", async () => {
  const app = await open("./composer.preview.tsx", { platform: "android", width: 390, height: 900 });
  await app.waitFor("label:Hint Ask anything");
  const line = app.layout("label:Hint Ask anything")?.height ?? 0;
  expect(line).toBeGreaterThan(0);
  for (const text of ["Listening…", "Queue a follow-up", "Steer the agent"]) expect([text, app.layout(`label:Hint ${text}`)?.height]).toEqual([text, line]);
});
