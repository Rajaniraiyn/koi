import { expect, open, test } from "nsh/test";
import type { Host } from "../host";
import { outcomeOf, sessionLink, targetOf, targetId, targetOfLink } from "./intent";

const desktop = { platform: "linux", width: 1200, height: 800 } as const;
const preview = "./intent.preview.tsx";
type App = Awaited<ReturnType<typeof open>>;

/** A machine that lists `ids`, up unless `connected` says it is not. */
const machine = (ids: string[], connected?: boolean) =>
  ({ sessions: () => ids.map((id) => ({ id })), ...(connected === undefined ? {} : { connected: () => connected }) }) as unknown as Host;

/** What the conversation shown says (the sidebar lists every title, so a title says nothing of what is shown). */
const reply = (name: string) => `text:echo: ${name}`;
const press = (app: App, query: string) => app.openWithUrl(`koi://notification?${query}`);

async function twoSessions() {
  const app = await open(preview, desktop);
  for (const prompt of ["alpha", "beta"]) {
    await app.press("role:button[New session in work]");
    await app.type("label:Prompt", prompt);
    await app.press("role:button[Send]");
    await app.waitFor(`text:${prompt}`);
  }
  return app;
}

test("a notification's id names its session, and one this app did not write names nothing", () => {
  const target = { host: "m\n1", session: "s 2", workspace: "/work/a b" };
  expect(targetOf(targetId(target))).toEqual(target);
  expect(targetOf(targetId({ host: "m", session: "s" }))).toEqual({ host: "m", session: "s" });
  for (const id of ["", "machine\nsession", "{}", '{"host":"m"}', "[1]"]) expect(targetOf(id)).toBeUndefined();
});

test("the session link round-trips, and other links name no session", () => {
  const target = { host: "this one", session: "abc", workspace: "/home/a b" };
  expect(targetOfLink(sessionLink(target))).toEqual(target);
  expect(targetOfLink(sessionLink({ host: "m", session: "s" }))).toEqual({ host: "m", session: "s" });
  for (const url of ["koi://pair?address=1.2.3.4:1&code=1", "koi://session?host=m", "https://session?host=m&id=s", "nonsense"]) expect(targetOfLink(url)).toBeUndefined();
});

test("a session opens once its machine lists it, waits while the machine or its list is not in, and is gone only when the list says so", () => {
  const target = { host: "m", session: "s" };
  const listed = machine(["x", "s"]);
  expect(outcomeOf(target, listed, true)).toEqual({ kind: "open", host: listed });
  // Not paired or not up yet: wait, until the wait is over.
  expect(outcomeOf(target, undefined, true)).toEqual({ kind: "wait" });
  expect(outcomeOf(target, undefined, false)).toEqual({ kind: "gone", host: undefined });
  // Up but nothing listed yet, or reconnecting: the list may still come.
  expect(outcomeOf(target, machine([]), true)).toEqual({ kind: "wait" });
  expect(outcomeOf(target, machine(["x"], false), true)).toEqual({ kind: "wait" });
  // A list that holds others and not this one is the whole list: it is gone, without waiting out the rest.
  const other = machine(["x"]);
  expect(outcomeOf(target, other, true)).toEqual({ kind: "gone", host: other });
  expect(outcomeOf(target, machine(["x"], true), false).kind).toBe("gone");
});

test("pressing a notification opens its session, whichever one is shown, and again when it is the one shown", async () => {
  const app = await twoSessions();
  await press(app, "session=alpha");
  await app.waitUntil(() => app.shows(reply("alpha")) && !app.shows(reply("beta")));
  await press(app, "session=beta");
  await app.waitUntil(() => app.shows(reply("beta")) && !app.shows(reply("alpha")));
  await press(app, "session=beta");
  await app.wait(100);
  expect(app.shows(reply("beta"))).toBe(true);
  expect(app.windowIds()).toEqual(["main"]);
});

test("a deleted session opens its workspace's new conversation with a notice, not a blank page", async () => {
  const app = await twoSessions();
  await press(app, "gone");
  await app.waitFor("text:That session is no longer on preview");
  await app.waitFor("label:Prompt");
  expect(app.shows(reply("alpha"))).toBe(false);
  expect(app.shows(reply("beta"))).toBe(false);
});

test("a session on a machine that is not up yet is held, and opens when it is", async () => {
  const app = await twoSessions();
  await press(app, "far");
  await app.wait(200);
  // Nothing moved while it waited.
  expect(app.shows(reply("beta"))).toBe(true);
  expect(app.shows(reply("far chat"))).toBe(false);
  await app.openWithUrl("koi://connect");
  await app.waitFor(reply("far chat"));
  expect(app.shows(reply("beta"))).toBe(false);
});

test("a koi://session link asks the same as a press, and a press this app did not write only shows the window", async () => {
  const app = await twoSessions();
  await app.openWithUrl(sessionLink({ host: "preview", session: "no such", workspace: "/work" }));
  await app.waitFor("text:That session is no longer on preview");
  await press(app, "id=machine%0Asession");
  await app.wait(100);
  expect(app.windowIds()).toEqual(["main"]);
});
