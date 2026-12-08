import { expect, open, test } from "nsh/test";

// Timer-delay regression budget for this headless fixture.
const budget = 125;

type App = Awaited<ReturnType<typeof open>>;

/** The largest timer delays since the last "Reset", longest first. */
async function longestDelays(app: App): Promise<number[]> {
  await app.press("role:button[Report]");
  await app.waitUntil(() => app.storage().delays !== undefined);
  const sample: unknown = JSON.parse(app.storage().delays);
  const delays = Array.isArray(sample) ? sample.filter((delay) => typeof delay === "number") : [];
  expect(delays.length).toBeGreaterThan(0);
  return delays;
}

test(`a session of 1000 turns with tool calls opens with no timer delay over ${budget} ms`, async () => {
  const app = await open("./long-thread.preview.tsx", { platform: "macos", width: 1280, height: 900, storage: { thread: "1000,0,0,1" } });
  await app.waitFor("role:button[Open]", { timeout: 30_000 });
  await app.press("role:button[Reset]");
  await app.press("role:button[Open]");
  // It opens at its end: the last turn's prompt.
  await app.waitFor("text:prompt 999");
  await app.wait(500);
  const delays = await longestDelays(app);
  console.log(`open: mount ${app.storage().opened} ms, largest timer delays ${delays.join(", ")} ms`);
  expect(delays[0]).toBeLessThan(budget);
}, 120_000);

test(`a long reply streams into a long session with no timer delay over ${budget} ms`, async () => {
  const app = await open("./long-thread.preview.tsx", { platform: "macos", width: 1280, height: 900, storage: { thread: "200,0,0,1", flood: "3000,2,150,400" } });
  await app.waitFor("role:button[Open]", { timeout: 30_000 });
  await app.press("role:button[Open]");
  await app.waitFor("text:prompt 199");
  await app.press("role:button[Reset]");
  await app.press("role:button[Stream]");
  await app.waitFor("text:/files2999$/", { timeout: 60_000 });
  const delays = await longestDelays(app);
  console.log(`stream: largest timer delays ${delays.join(", ")} ms`);
  expect(delays[0]).toBeLessThan(budget);
}, 120_000);
