import { expect, open, test } from "nsh/test";

const options = (steps = "") => ({ platform: "macos" as const, width: 1100, height: 900, storage: { steps } });
const agent = "role:button[Agent Scan the repository]";
const panel = "label:Agent panel";

test("a history page's agent row shows its preview, opening it reads the run once, and its whole steps appear", async () => {
  const app = await open("./run-preview.preview.tsx", options());
  await app.waitFor("text:Scanning the repository.");
  await app.waitFor(agent);
  // The page held the run's last step only: nothing is read until the agent is opened.
  expect(app.shows("text:Reads of the run 0")).toBe(true);
  await app.press(agent);
  // The page held one step of the five; the panel lists all of them, as "Used 5 other tools" over a row each.
  await app.waitFor(`${panel} >> text:Used 5 other tools`);
  expect(app.count(`${panel} >> text:Bash`)).toBe(5);
  expect(app.shows("text:Reads of the run 1")).toBe(true);
  // Opened again: the run is whole now, and it is not read again.
  await app.press(agent);
  await app.wait(300);
  expect(app.shows("text:Reads of the run 1")).toBe(true);
});

test("a read of the run that fails leaves the preview, and opening again reads again", async () => {
  const app = await open("./run-preview.preview.tsx", options("fail"));
  await app.waitFor(agent);
  await app.press(agent);
  await app.waitFor("text:Reads of the run 1");
  expect(app.shows(`${panel} >> text:Used 5 other tools`)).toBe(false);
  await app.press(agent);
  await app.waitFor("text:Reads of the run 2");
});
