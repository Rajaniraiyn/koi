import { expect, open, test } from "nsh/test";

// A long session (`long-thread.preview.tsx`) opens, and a long reply streams into it, without any JS call coming near
// NSH's 2 s cut-off on a phone. Calls are timed here, headless on a desktop-class machine; a phone runs JS about 8x
// slower, and a further 2x leaves room for a busy runner and a heavier session: no call may pass 2000 / 8 / 2 ms.
const budget = 2000 / 8 / 2;

type App = Awaited<ReturnType<typeof open>>;

/** The longest calls since the last "Reset", longest first. */
async function longestCalls(app: App): Promise<number[]> {
  await app.press("role:button[Report]");
  await app.waitUntil(() => app.storage().calls !== undefined);
  const calls: unknown = JSON.parse(app.storage().calls);
  return Array.isArray(calls) ? calls.filter((call) => typeof call === "number") : [];
}

test(`a session of 1000 turns, each with tool calls, opens with no call over ${budget} ms`, async () => {
  const app = await open("./long-thread.preview.tsx", { platform: "macos", width: 1280, height: 900, storage: { thread: "1000,0,0,1" } });
  await app.waitFor("role:button[Open]", { timeout: 30_000 });
  await app.press("role:button[Reset]");
  await app.press("role:button[Open]");
  // It opens at its end: the last turn's prompt.
  await app.waitFor("text:prompt 999");
  await app.wait(500);
  const calls = await longestCalls(app);
  console.log(`open: mount ${app.storage().opened} ms; longest calls ${calls.join(", ")} ms`);
  expect(calls.length).toBeGreaterThan(0);
  expect(Math.max(...calls)).toBeLessThan(budget);
}, 120_000);

test(`a long reply streams into a long session with no call over ${budget} ms`, async () => {
  const app = await open("./long-thread.preview.tsx", { platform: "macos", width: 1280, height: 900, storage: { thread: "200,0,0,1", flood: "3000,2,150,400" } });
  await app.waitFor("role:button[Open]", { timeout: 30_000 });
  await app.press("role:button[Open]");
  await app.waitFor("text:prompt 199");
  await app.press("role:button[Reset]");
  await app.press("role:button[Stream]");
  await app.waitFor("text:/files2999$/", { timeout: 60_000 });
  const calls = await longestCalls(app);
  console.log(`stream: longest calls ${calls.join(", ")} ms`);
  expect(Math.max(...calls)).toBeLessThan(budget);
}, 120_000);
