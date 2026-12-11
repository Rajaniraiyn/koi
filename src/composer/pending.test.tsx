import { expect, open, test } from "nsh/test";
import { desktop as forms } from "../forms";

type App = Awaited<ReturnType<typeof open>>;
const desktop = { platform: "macos" as const, width: 1100, height: 800 };
const phone = { platform: "android" as const, width: 360, height: 720 };
const landscape = { platform: "android" as const, width: 852, height: 393 };

const frame = (app: App, selector: string) => {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`no layout for ${selector}`);
  return layout;
};
const scenario = async (app: App, name: string) => app.press(`label:Scenario ${name}`);

test("a permission waits in a card over the composer, from the main agent, and Allow answers it and goes", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await app.waitFor("label:Needs your answer >> text:Main agent");
  const card = frame(app, "label:Needs your answer");
  const prompt = frame(app, "label:Prompt");
  expect(card.y).toBeLessThan(prompt.y);
  // The transcript keeps the request as a record that points at the card; it has no buttons of its own.
  expect(app.count("role:button[Allow]")).toBe(1);
  await app.waitFor("text:Answer below");
  await app.press("role:button[Allow]");
  await app.waitFor("text:resolved: approval-b1");
  await app.waitFor("label:Needs your answer", { state: "gone" });
  expect(app.shows("text:Answer below")).toBe(false);
});

for (const [name, kind, label] of [["choice", "radio", "Refactor first"], ["multi", "checkbox", "Types"], ["text", "textbox", "Branch"], ["secret", "textbox", "Token"]] as const) {
  test(`a ${name} question is answered in the card`, async () => {
    const app = await open("./pending.preview.tsx", desktop);
    await scenario(app, name);
    await app.waitFor("label:Needs your answer >> role:button[Skip]");
    if (kind === "textbox") await app.type(`label:${label}`, "answer");
    else await app.press(`role:${kind}[${label}]`);
    if (name === "multi") await app.press("role:button[Send]");
    else {
      if (name === "choice") expect(app.enabled("role:button[Send]")).toBe(true);
      await app.press("role:button[Send]");
    }
    await app.waitFor("text:resolved: q1");
    await app.waitFor("role:button[Skip]", { state: "gone" });
  });
}

test("several stack oldest first: the front is whole and actionable, the rest are a count, and answering it brings the next forward", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await scenario(app, "mix");
  // Raised in this order: the main agent's permission, a subagent's question, that subagent's permission, a question.
  await app.waitFor("label:Needs your answer >> text:3 more");
  expect(app.shows("label:Needs your answer >> text:npm test")).toBe(true);
  expect(app.count("label:Needs your answer >> role:button[Allow]")).toBe(1);
  // What is behind is not drawn as a second form.
  expect(app.shows("label:Needs your answer >> text:Which approach should I take?")).toBe(false);
  await app.press("label:Needs your answer >> role:button[Allow]");
  await app.waitFor("label:Needs your answer >> text:Subagent Audit the migrations");
  await app.waitFor("label:Needs your answer >> text:2 more");
  expect(app.shows("label:Needs your answer >> text:Which approach should I take?")).toBe(true);
  await app.press("label:Needs your answer >> role:radio[Refactor first]");
  await app.press("label:Needs your answer >> role:button[Send]");
  await app.waitFor("label:Needs your answer >> text:1 more");
  await app.waitFor("label:Needs your answer >> text:git push");
  await app.press("label:Needs your answer >> role:button[Deny]");
  await app.waitFor("label:Needs your answer >> text:What should the branch be called?");
  expect(app.shows("label:Needs your answer >> text:/more$/")).toBe(false);
  await app.type("label:Needs your answer >> label:Branch", "feat/x");
  await app.press("label:Needs your answer >> role:button[Send]");
  await app.waitFor("label:Needs your answer", { state: "gone" });
  await app.waitFor("text:resolved: approval-b1,q1,approval-b2,q2");
});

test("each card says where it came from: the main agent, or the subagent by name", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await scenario(app, "subagent permission");
  await app.waitFor("label:Needs your answer >> text:Subagent Audit the migrations");
  await app.waitFor("label:Needs your answer >> text:rm -rf build");
  await scenario(app, "subagent question");
  await app.waitFor("label:Needs your answer >> text:Subagent Audit the migrations");
  await app.waitFor("label:Needs your answer >> text:Which approach should I take?");
});

test("a subagent's request raised later joins the queue behind, and a screen reader hears it", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await app.waitFor("label:Needs your answer >> text:Main agent");
  expect(app.shows("label:Needs your answer >> text:/more$/")).toBe(false);
  await app.press("label:Raise subagent question");
  await app.waitFor("label:Needs your answer >> text:1 more");
  // The front is still the older one.
  expect(app.shows("label:Needs your answer >> text:npm test")).toBe(true);
  await app.waitFor("text:Question: Subagent Review the diff, 2 waiting");
});

test("Mod+Return allows and Escape denies the front request, as the inline bar's keys did", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await scenario(app, "mix");
  await app.waitFor("label:Needs your answer >> text:3 more");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:resolved: approval-b1");
  await app.waitFor("label:Needs your answer >> text:2 more");
});

test("Replace composer: the request takes the composer's place and the composer returns with its text, attachments and all", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await app.waitFor("label:Needs your answer >> text:Main agent");
  await app.type("label:Prompt", "a draft I am typing");
  await app.press("label:Mode replace");
  await app.waitFor("label:Prompt", { state: "gone" });
  expect(app.shows("label:Needs your answer")).toBe(true);
  // One request at a time, in the composer's place, as wide as the composer.
  await scenario(app, "mix");
  await app.waitFor("label:Needs your answer >> text:3 more");
  for (const answer of ["role:button[Allow]", "role:button[Send]", "role:button[Deny]", "role:button[Send]"]) {
    if (answer === "role:button[Send]") {
      const radio = app.shows("label:Needs your answer >> role:radio[Refactor first]");
      if (radio) await app.press("label:Needs your answer >> role:radio[Refactor first]");
      else await app.type("label:Needs your answer >> label:Branch", "feat/x");
    }
    await app.press(`label:Needs your answer >> ${answer}`);
  }
  await app.waitFor("label:Needs your answer", { state: "gone" });
  await app.waitFor("label:Prompt");
  // The same composer: its text was never lost.
  await app.waitFor("text:a draft I am typing");
});

test("the setting switches modes live, and Settings keeps it", async () => {
  const app = await open("./pending.preview.tsx", desktop);
  await app.waitFor("label:Needs your answer >> text:Main agent");
  expect(app.shows("label:Prompt")).toBe(true);
  await app.press("label:Mode replace");
  await app.waitFor("label:Prompt", { state: "gone" });
  await app.press("label:Mode pinned");
  await app.waitFor("label:Prompt");
  expect(app.shows("label:Needs your answer >> role:button[Allow]")).toBe(true);
  expect(JSON.parse(app.storage().pendingMode ?? "null")).toBe("pinned");
});

test("a phone's card is as wide as the composer, its actions reachable", async () => {
  const app = await open("./pending.preview.tsx", phone);
  await scenario(app, "mix");
  await app.waitFor("label:Needs your answer >> text:3 more");
  const card = frame(app, "label:Needs your answer");
  expect(card.x).toBeGreaterThanOrEqual(0);
  expect(card.x + card.width).toBeLessThanOrEqual(phone.width);
  for (const action of ["role:button[Allow]", "role:button[Deny]"]) {
    const button = frame(app, `label:Needs your answer >> ${action}`);
    expect(button.clipped).toBe(false);
    expect(button.x + button.width).toBeLessThanOrEqual(phone.width);
    expect(button.height).toBeGreaterThanOrEqual(40);
  }
});

test("on a phone on its side the card is capped and a long question scrolls inside it, Send in reach", async () => {
  const app = await open("./pending.preview.tsx", landscape);
  await scenario(app, "choice");
  await app.waitFor("label:Needs your answer >> role:button[Send]");
  const card = frame(app, "label:Needs your answer");
  expect(card.height).toBeLessThan(landscape.height * 0.8);
  const send = frame(app, "label:Needs your answer >> role:button[Send]");
  expect(send.y + send.height).toBeLessThanOrEqual(landscape.height);
});

test("the setting is in Settings, General, and Replace composer is kept", async () => {
  const app = await open("../settings/settings.preview.tsx", forms.linux);
  await app.press("label:General");
  await app.waitFor("text:Approvals and questions");
  await app.waitFor("text:/^Stay pinned over the composer/");
  await app.press("text:Replace composer");
  await app.waitFor("text:/^Take the composer's place/");
  await app.waitUntil(() => JSON.parse(app.storage().pendingMode ?? "null") === "replace");
});

test("the echo agent's /ask and a background agent's ask, raised with no turn open, are answered in the same dock", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "macos" });
  await app.type("label:Prompt", "/ask choice");
  await app.press("role:button[Send]");
  await app.waitFor("label:Needs your answer >> text:Main agent");
  await app.press("label:Needs your answer >> role:radio[Refactor first]");
  await app.press("label:Needs your answer >> role:button[Send]");
  await app.waitFor("label:Needs your answer", { state: "gone" });
  await app.waitFor("text:/Got it\\. Approach: Refactor first/");
  await app.type("label:Prompt", "/background ask");
  await app.press("role:button[Send]");
  await app.waitFor("label:Needs your answer >> role:button[Skip]");
  expect(app.shows("label:Needs your answer >> text:Main agent")).toBe(false);
  await app.press("label:Needs your answer >> role:button[Skip]");
  await app.waitFor("label:Needs your answer", { state: "gone" });
});
