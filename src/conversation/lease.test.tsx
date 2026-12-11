// Stage 6 at its views: a host is asked to follow a run's steps and a call's live output only while a row of them is open, and a press that
// looks near follows the run a moment ahead (`sync/views.test.ts` holds the wire's side).
import { expect, open, test } from "nsh/test";
import { sleep } from "../lib/sleep";

const leases = async (app: Awaited<ReturnType<typeof open>>) => {
  await app.press("role:button[Leases]");
  const said = app.texts().find((text) => text.startsWith("leases ")) ?? "";
  return JSON.parse(said.slice("leases ".length)) as { chats: number; runs: number; outputs: number };
};

/** The outputs held, once they are `want`: opening the row asks the host to resume the chat, whose answer the transcript takes in again. */
async function outputsBecome(app: Awaited<ReturnType<typeof open>>, want: number) {
  for (const start = Date.now(); Date.now() - start < 5_000; await sleep(100)) {
    if ((await leases(app)).outputs === want) return;
  }
  expect((await leases(app)).outputs).toBe(want);
}

/** The runs held, once they are `want` (the hold ends on a timer, so a test waits for it). */
async function runsBecome(app: Awaited<ReturnType<typeof open>>, want: number, within: number) {
  for (const start = Date.now(); Date.now() - start < within; await sleep(200)) {
    if ((await leases(app)).runs === want) return;
  }
  expect((await leases(app)).runs).toBe(want);
}

test("a pointer resting on an agent's row follows its run a moment ahead of the press, and lets go if it is not pressed", async () => {
  const app = await open("./lease.preview.tsx", { platform: "macos", width: 1000, height: 800, reducedMotion: true });
  await app.waitFor("text:Working on it", { timeout: 60_000 });
  const agent = "role:button[Agent Task 0]";
  await app.waitFor(agent);
  expect((await leases(app)).runs).toBe(0);
  await app.hover(agent);
  await runsBecome(app, 1, 3_000);
  // Not pressed: the hold ends by itself.
  await app.hover("text:Working on it");
  await runsBecome(app, 0, 8_000);
});

test("a shell call's output is followed while its row is open, and not once it closes", async () => {
  const app = await open("./lease.preview.tsx", { platform: "macos", width: 1000, height: 800, reducedMotion: true });
  await app.waitFor("text:Working on it", { timeout: 60_000 });
  const call = "role:button[bash]";
  await app.waitFor(call);
  if (app.accessibility(call)?.expanded) await app.press(call);
  expect((await leases(app)).outputs).toBe(0);
  await app.press(call);
  await app.waitFor(call);
  expect(app.accessibility(call)?.expanded).toBe(true);
  await outputsBecome(app, 1);
  await app.press(call);
  await app.waitFor(call);
  expect(app.accessibility(call)?.expanded).toBe(false);
  await outputsBecome(app, 0);
});
