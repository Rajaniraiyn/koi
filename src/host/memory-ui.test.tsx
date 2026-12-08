// What a session's conversation holds once it is closed: opened, scrolled and closed many times over long stored
// sessions, the process (its `RssAnon`, as `memory.test.ts` reads it) must not grow cycle after cycle.
import { readFile } from "fs/promises";
import { expect, open, test } from "nsh/test";

const mb = (kilobytes: number) => Math.round(kilobytes / 102.4) / 10;

async function anon(app: Awaited<ReturnType<typeof open>>) {
  await app.wait(300);
  return Number(/RssAnon:\s+(\d+)/.exec(await readFile("/proc/self/status", "utf8"))?.[1]);
}

test("opening and closing long conversations again and again does not grow the process", async () => {
  const app = await open("./memory.preview.tsx", { platform: "macos", width: 1280, height: 900 });
  await app.waitFor("role:button[Open a]", { timeout: 60_000 });
  const start = await anon(app);
  const ids = ["a", "b", "c", "d", "e", "f"];
  const cycle = async () => {
    for (const id of ids) {
      await app.press(`role:button[Open ${id}]`);
      await app.waitFor("label:Prompt");
      await app.wait(200);
      await app.press("role:button[Close]");
      await app.waitFor("label:Prompt", { state: "gone" });
    }
  };
  for (let n = 0; n < 3; n++) await cycle();
  const warm = await anon(app);
  const trend: number[] = [];
  for (let n = 0; n < 8; n++) (await cycle(), trend.push(mb(await anon(app))));
  const after = await anon(app);
  console.log(`conversations: mounted ${mb(start)} MB, warm ${mb(warm)}, trend ${trend.join(" ")}, after ${mb(after)} (${mb(after - warm)} MB growth)`);
  expect(after - warm).toBeLessThan(Math.max(8 * 1024, warm * 0.05));
}, 600_000);
