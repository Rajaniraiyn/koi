// The delegated task's panel, for each way its machine stands from this device: the card, the header and the body read one answer.
import { expect, open, test } from "nsh/test";

const app = () => open("./delegated.preview.tsx", { platform: "android", width: 400, height: 1100 });

test("a run on the host the phone mirrors (`this`, not in its list) shows the child live, never unreachable", async () => {
  const shown = await app();
  await shown.waitFor("label:Mirrored >> text:Child is live here");
  expect(shown.shows("label:Mirrored >> text:can't be reached")).toBe(false);
  expect(shown.shows("label:Mirrored >> text:Running")).toBe(true);
});

test("a paired machine given up on is unreachable, and says what it last reported", async () => {
  const shown = await app();
  await shown.waitFor("label:Offline >> text:raj on linux can't be reached");
  expect(shown.shows("label:Offline >> text:Unreachable")).toBe(true);
  expect(shown.shows("label:Offline >> text:Child is live here")).toBe(false);
  expect(shown.shows("label:Offline >> text:Removed 3 worktrees")).toBe(true);
});

test("a machine this device does not list is not called unreachable: its record is shown, the status as its host said", async () => {
  const shown = await app();
  await shown.waitFor("label:Unlisted >> text:Not connected to raj on linux");
  expect(shown.shows("label:Unlisted >> text:can't be reached")).toBe(false);
  expect(shown.shows("label:Unlisted >> text:Running")).toBe(true);
  // An older host's record (a link word this build does not know) reads the same.
  await shown.waitFor("label:Older >> text:Not connected to raj on linux");
  expect(shown.shows("label:Older >> text:Running")).toBe(true);
});
