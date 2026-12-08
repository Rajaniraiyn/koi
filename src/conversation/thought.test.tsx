// A thought's row shows its state and how long it took, whichever harness wrote it.
import { expect, open, test } from "nsh/test";

test("a thought streams as a running Thinking row with its seconds, and ends as Thought keeping the time it took", async () => {
  const app = await open("./thought.preview.tsx", { platform: "android", width: 400, height: 600 });
  await app.waitFor("role:button[Thinking]");
  expect(app.shows("role:button[Thought]")).toBe(false);
  await app.waitFor("text:1s");
  await app.press("label:Finish thinking");
  await app.waitFor("role:button[Thought]");
  expect(app.shows("role:button[Thinking]")).toBe(false);
  expect(app.shows("text:1s")).toBe(true);
});
