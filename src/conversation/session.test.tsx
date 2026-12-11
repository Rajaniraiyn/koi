import { expect, open, test } from "nsh/test";

test("a reply streams in, its tool asks for approval, and its result replaces the request", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.waitFor("text:What should we work on?");
  // Nothing to send: the mic holds Send's slot.
  expect(app.shows("role:button[Send]")).toBe(false);
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
  expect(app.shows("text:What should we work on?")).toBe(false);
  await app.waitFor("text:Needs approval");
  await app.press("role:button[Allow]");
  // The turn ended: Stop gives the slot back to the mic.
  await app.waitFor("role:button[Stop]", { state: "gone" });
  expect(app.shows("role:button[Dictate]")).toBe(true);
  expect(app.shows("role:button[Allow]")).toBe(false);
  // The settled call stays where it ran, and its row opens to the command's output.
  await app.waitFor("role:button[ls]");
  await app.press("role:button[ls]");
  await app.waitFor("label:Command output");
  // An idle session can browse other harnesses after its first turn (a press on the transcript took the focus off the
  // prompt, whose card folds to its pill: pressing it brings the chips back).
  await app.press("label:Prompt");
  await app.press("role:button[Model]");
  await app.waitFor("text:Opus 5.5");
  expect(app.enabled("label:Codex")).toBe(true);
  await app.type("label:Search models", "6.2");
  await app.waitFor("text:GPT-6.2-Sol");
  expect(app.enabled("role:option[GPT-6.2-Sol]")).toBe(true);
  await app.clear("label:Search models");
  await app.type("label:Search models", "sonnet");
  expect(app.enabled("role:option[Sonnet 5.5]")).toBe(true);
  await app.press("role:option[Sonnet 5.5]");
  expect(app.dialogs().at(-1)).toMatchObject({ title: "Switch model?" });
  await app.waitFor("role:button[Model] >> text:Opus 5.5");
  app.onDialog(() => "Switch harness");
  await app.press("role:button[Model]");
  await app.press("role:button[Codex]");
  await app.press("role:option[GPT-6.2-Sol]");
  expect(app.dialogs().at(-1)).toMatchObject({ title: "Switch harness?" });
  await app.waitFor("role:button[Model] >> text:GPT-6.2-Sol");
  expect(app.shows("text:echo: hi")).toBe(true);
});

test("the model picker lists an agent's real models, older ones folded, and choosing another agent's switches it", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  // Mod+Shift+M opens it on the session's agent; its "default" alias is not listed, its newest model stands for it.
  // A compact room's composer rests as a pill without its chips: focusing its text grows it into the card.
  await app.press("label:Prompt >> nth=0");
  await app.waitFor("role:button[Model] >> text:Opus 5.5");
  await app.keyboard.press("mod+shift+m");
  await app.waitFor("role:option[Sonnet 5.5]");
  // The chosen model is filled, not ticked; screen readers hear it checked.
  expect(app.accessibility("role:option[Opus 5.5]")?.checked).toBe("true");
  expect(app.shows("text:Default (recommended)")).toBe(false);
  expect(app.shows("text:Opus 4.7")).toBe(false);
  await app.press("text:Older models (1)");
  await app.waitFor("text:Opus 4.7");
  await app.press("role:button[Codex]");
  await app.waitFor("text:GPT-6.2-Astra");
  expect(app.shows("text:GPT-6-Sol")).toBe(false);
  await app.press("text:GPT-6.2-Astra");
  await app.waitFor("label:Models", { state: "gone" });
  await app.waitFor("role:button[Model] >> text:GPT-6.2-Astra");
});

test("a model starred in the picker shows under Favorites", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.press("role:button[Model]");
  await app.press("label:Add Sonnet 5.5 to favorites");
  await app.waitFor("role:button[Favorites]");
  await app.press("role:button[Favorites]");
  await app.waitFor("label:Remove Sonnet 5.5 from favorites");
  expect(app.shows("role:option[Opus 5.5]")).toBe(false);
});

test("on a phone the composer and its model picker work", async () => {
  // Android's picker is a sheet the app draws; iOS's is the system's menu, which a headless run cannot open.
  const app = await open("./session.preview.tsx", { platform: "android" });
  await app.waitFor("label:Prompt");
  await app.press("label:Prompt >> nth=0");
  await app.press("role:button[Model]");
  await app.waitFor("text:Sonnet 5.5");
});

test("while the agent works the timeline says so, a prompt steers it once the agent takes it in, and Stop stops it", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:Needs approval");
  expect(app.shows("role:button[Stop]")).toBe(true);
  expect(app.shows("role:button[Send]")).toBe(false);
  await app.type("label:Prompt", "also this");
  await app.press("role:button[Steer the running turn]");
  // The echo agent takes a steer in after its tool: until then it waits.
  await app.waitFor("text:Waiting for the agent's next step");
  await app.press("role:button[Allow]");
  await app.waitFor("text:steered: also this");
  expect(app.shows("text:also this")).toBe(true);
  expect(app.shows("text:Waiting for the agent's next step")).toBe(false);
  // A steer the agent never took in says so once the turn stops.
  await app.type("label:Prompt", "next");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.type("label:Prompt", "too late");
  await app.press("role:button[Steer the running turn]");
  // While the approval waits, Escape would deny it: Stop stops the turn (Escape stops one with nothing waiting: focus.test.tsx).
  await app.press("role:button[Stop]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.waitFor("text:Not delivered");
});

// A headless input's caret moves as text is typed and deleted (not with the arrows): the caret goes to the start by
// clearing the prompt, to the end by typing.
test("Up at the start of the prompt recalls the prompts sent before, Down at its end walks back; not while images wait", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.type("label:Prompt", "first");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  // The caret after what is typed: Up recalls nothing.
  await app.type("label:Prompt", "draft");
  await app.keyboard.press("up");
  expect(app.value("label:Prompt")).toBe("draft");
  // At the start, it recalls the prompt sent before, and leaves the caret at its start, where Down does nothing.
  await app.clear("label:Prompt");
  await app.keyboard.press("up");
  expect(app.value("label:Prompt")).toBe("first");
  await app.keyboard.press("down");
  expect(app.value("label:Prompt")).toBe("first");
  // At its end Down walks back to what was typed before (nothing).
  await app.type("label:Prompt", "!");
  await app.keyboard.press("backspace");
  await app.keyboard.press("down");
  expect(app.value("label:Prompt")).toBe("");
  // With an image waiting the arrows are the text's.
  await app.paste("label:Prompt", { files: ["src/assets/icon.png"] });
  await app.waitFor("label:Remove icon.png");
  await app.keyboard.press("up");
  expect(app.value("label:Prompt")).toBe("");
});

test("a session opened mid-turn on another device shows the same working time", async () => {
  const app = await open("./session-mirror.preview.tsx", { platform: "macos", width: 1400 });
  await app.waitFor("id:phone >> text:/^Working for/");
  // The host's view (opened at the start) and the mirror's (opened 2.3 s in), side by side.
  const times = () => app.texts().filter((text) => text.startsWith("Working for"));
  for (let i = 0; i < 3; i++) {
    const [desk, phone] = times();
    expect(phone).toBe(desk);
    expect(Number(phone.match(/(\d+)s$/)?.[1])).toBeGreaterThanOrEqual(2);
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
});
