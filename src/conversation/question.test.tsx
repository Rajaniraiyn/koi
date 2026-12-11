import { expect, open, test } from "nsh/test";

async function asked(prompt: string, options: Parameters<typeof open>[1] = { platform: "macos" }) {
  const app = await open("./session.preview.tsx", options);
  await app.type("label:Prompt", prompt);
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Skip]");
  return app;
}

test("a question is a card: choices, an other answer, free text; Send waits for the required ones, and the answers stay read-only", async () => {
  const app = await asked("/ask");
  await app.waitFor("text:Which approach should I take?");
  expect(app.shows("label:Question")).toBe(true);
  // Required questions are open: Send is off until they are answered.
  expect(app.enabled("role:button[Send]")).toBe(false);
  await app.press("role:radio[Refactor first]");
  expect(app.enabled("role:button[Send]")).toBe(false);
  await app.type("label:Branch", "feat/ask");
  expect(app.enabled("role:button[Send]")).toBe(true);
  // A multi-select with an "other" answer of its own.
  await app.press("role:checkbox[Types]");
  await app.press("role:checkbox[Tests]");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Skip]", { state: "gone" });
  await app.waitFor("text:Answered");
  await app.waitFor("text:Refactor first");
  await app.waitFor("text:Types, Tests");
  await app.waitFor("text:feat/ask");
  await app.waitFor("text:/Got it\\. Approach: Refactor first; Checks: Types, Tests; Branch: feat\\/ask/");
  expect(app.shows("role:radio[Refactor first]")).toBe(false);
});

test("an other answer is typed in its own field, and a skipped question says so", async () => {
  const app = await asked("/ask choice");
  await app.press("role:radio[Other]");
  expect(app.enabled("role:button[Send]")).toBe(false);
  await app.type("label:Approach: your own answer", "Both");
  expect(app.enabled("role:button[Send]")).toBe(true);
  await app.press("role:button[Skip]");
  await app.waitFor("text:Skipped");
  await app.waitFor("text:/Skipped, so I will pick for you/");
});

test("a secret question types masked, and its answer is never shown", async () => {
  const app = await asked("/ask secret");
  await app.type("label:Token", "hunter2");
  await app.press("role:button[Send]");
  await app.waitFor("text:Hidden");
  expect(app.texts().some((text) => text.includes("hunter2") && !text.startsWith("Got it"))).toBe(false);
});

test("on a phone the card's rows are full touch targets and it fits the width", async () => {
  const app = await asked("/ask choice", { platform: "ios", width: 390, height: 844 });
  await app.wait(300);
  for (const selector of ["role:radio[Refactor first]", "role:radio[Other]", "role:button[Send]", "role:button[Skip]"]) {
    const layout = app.layout(selector);
    if (!layout) throw new Error(`${selector} is not shown`);
    expect(layout.height).toBeGreaterThanOrEqual(selector.includes("button") ? 36 : 44);
    expect(layout.x).toBeGreaterThanOrEqual(0);
    expect(layout.x + layout.width).toBeLessThanOrEqual(390);
  }
});

test("the preview's pending, answered and skipped questions each read as what they are", async () => {
  const app = await open("./question.preview.tsx", { platform: "macos" });
  await app.waitFor("text:Which approach should I take?");
  // The conversation answers its pending questions in one dock over the composer (the oldest first, the rest counted); each
  // one's row in the transcript points there.
  expect(app.count("role:button[Send]")).toBe(1);
  expect(app.count("text:Answer below")).toBe(3);
  await app.waitFor("text:2 more");
  await app.waitFor("text:Answered");
  await app.waitFor("text:Skipped");
  await app.waitFor("text:Audit the migrations asks");
  // An answered secret says only that it was hidden; a failed send keeps the card and says why.
  await app.waitFor("text:Hidden");
  await app.press("role:radio[Refactor first]");
  await app.press("role:radio[Add the feature]");
  await app.waitFor("text:/export function feature/");
  await app.type("label:Branch", "feat/x");
  await app.press("role:button[Send]");
  await app.waitFor("text:The preview answers nothing.");
  expect(app.enabled("role:button[Send]")).toBe(true);
});
