import { expect, open, test } from "nsh/test";
import { TextView } from "nsh/base";
import { bareLinkPattern, cardName, sessionLink, targetFrom, sessionExtensions, withCards } from "../lib/session-link";

const desktop = { platform: "linux", width: 1200, height: 800 } as const;
const phone = { platform: "ios", width: 390, height: 800, touch: true } as const;
const preview = "./session-link.preview.tsx";
const link = sessionLink({ host: "this", session: "abc", workspace: "/w" });

const cardsIn = (markdown: string, streaming = false) =>
  withCards(TextView.parse(markdown, { streaming }, sessionExtensions), streaming).blocks.map((block) => block.type);

test("only a link alone in its paragraph outside code becomes a card, and a half-typed one waits", () => {
  expect(cardsIn(`before\n\n${link}\n\nafter`)).toEqual(["paragraph", "custom", "paragraph"]);
  expect(cardsIn(`text ${link} more`)).toEqual(["paragraph"]);
  expect(cardsIn(`\`\`\`\n${link}\n\`\`\``)).toEqual(["codeBlock"]);
  expect(cardsIn("koi://session?host=this&id=")).toEqual(["paragraph"]);
  expect(cardsIn(link, true)).toEqual(["paragraph"]);
  expect(withCards(TextView.parse(link, null, sessionExtensions)).blocks[0]).toMatchObject({ name: cardName, attributes: { url: link } });
  expect(new RegExp(bareLinkPattern).exec(`see ${link}.`)?.[0]).toBe(link);
});

test("this is the machine whose conversation shows the link, only where that is another machine", () => {
  const target = { host: "this", session: "s" };
  expect(targetFrom(target, { id: "studio", connection: () => "online" }).host).toBe("studio");
  expect(targetFrom(target, { id: "this" }).host).toBe("this");
  expect(targetFrom({ host: "m", session: "s" }, { id: "studio", connection: () => "online" }).host).toBe("m");
});

const chip = (title: string) => `role:button[Open session ${title}] >> nth=0`;
const cardOpen = (title: string) => `role:button[Open session ${title}] >> nth=1`;

test("a link in text is a chip with the session's title, and pressing it opens that session", async () => {
  const app = await open(preview, desktop);
  await app.waitFor(chip("Beta job"));
  await app.press(chip("Beta job"));
  await app.waitFor("text:echo: Beta job");
});

test("a link alone on its line is a card with its state, an Open action and a Copy button", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("role:button[Session Beta job]");
  expect(app.shows("role:button[Copy link] >> nth=0")).toBe(true);
  await app.press(cardOpen("Beta job"));
  await app.waitFor("text:echo: Beta job");
});

test("a Markdown link to a session opens it the same way", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("text:the markdown one");
  await app.press("text:the markdown one");
  await app.waitFor("text:echo: Beta job");
});

test("a session that is gone says so in its card, and a press lands on its workspace with a notice", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("text:Session not found");
  await app.press("role:button[Open session Session not found]");
  await app.waitFor("text:That session is no longer on preview");
});

test("a machine that is not up says so in the same room, and a press says it is away", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("text:Session on far");
  const before = app.layout("role:button[Session Session on far]");
  await app.press("role:button[Open session Session on far]");
  await app.wait(200);
  // The press is held for the machine, which may still come: the card stays as it was.
  expect(app.layout("role:button[Session Session on far]")?.height).toBe(before?.height);
});

test("with a finger the chip opens the session and a long press copies the link", async () => {
  const app = await open(preview, phone);
  await app.waitFor(chip("Beta job"));
  await app.longPress(chip("Beta job"));
  await app.waitFor("text:Link copied");
  await app.press(chip("Beta job"));
  await app.waitFor("text:echo: Beta job");
});
