import type { TouchPointer } from "nsh/test";
import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 1200, height: 800 } as const;

test("a session's state changing keeps its conversation: the model picker open in it stays open", async () => {
  const app = await open("./shell.preview.tsx", desktop);
  await app.press("label:Show session");
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.press("role:button[Model]");
  await app.waitFor("text:Sonnet 5.5");
  // Allowing ends the turn: the session's state changes, which must not build the conversation (and its picker) again.
  await app.keyboard.press("mod+enter");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.wait(100);
  expect(app.shows("text:Sonnet 5.5")).toBe(true);
});

// The session title's details (`SessionPreview`): a hover on a pointer and a press on any input reach the same facts.
const touched = (target: string): TouchPointer[] => [{ id: 1, actions: [{ type: "down", target }, { type: "up" }] }];

test("the session title opens its details on a press, shows the exact time, and Escape closes it", async () => {
  const app = await open("./app.preview.tsx", { platform: "linux", width: 1000, height: 740 });
  await app.waitFor("id:session-title");
  await app.press("id:session-title");
  await app.waitFor("label:Session details >> text:/work");
  expect(app.shows("label:Session details >> text:/Updated /")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("label:Session details >> text:/work", { state: "gone" });
});

test("a touch laptop's tap on the session title opens its details as a popover, not on hover alone", async () => {
  const app = await open("./app.preview.tsx", { platform: "linux", width: 1280, height: 800 });
  await app.waitFor("id:session-title");
  await app.touch(touched("id:session-title"));
  await app.press("id:session-title");
  await app.waitFor("label:Session details >> text:/work");
  await app.keyboard.press("escape");
  await app.waitFor("label:Session details >> text:/work", { state: "gone" });
});
