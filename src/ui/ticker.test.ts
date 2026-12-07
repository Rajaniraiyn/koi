import { effect, signal } from "nsh";
import { expect, test } from "nsh/test";
import { ticker } from "./ticker";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a ticker runs only while something reads it", async () => {
  const now = ticker(10);
  const reading = signal(true);
  let reads = 0;
  effect(() => {
    if (!reading()) return;
    now();
    reads++;
  });
  await pause(80);
  expect(reads).toBeGreaterThan(2);
  reading.set(false);
  await pause(30);
  const stopped = reads;
  await pause(80);
  expect(reads).toBe(stopped);
  reading.set(true);
  await pause(80);
  expect(reads).toBeGreaterThan(stopped + 2);
});
