import { expect, test } from "nsh/test";
import { effect, signal } from "nsh";
import { freezeWhileHidden } from "./freeze";

test("a source hidden wakes nothing: the view holds what it showed, and takes the latest once when shown", () => {
  const source = signal(1);
  const visible = signal(true);
  let reads = 0;
  const held = freezeWhileHidden(() => (reads++, source()), visible);
  let woken = 0;
  effect(() => {
    held();
    woken++;
  });
  expect(held()).toBe(1);
  visible.set(false);
  const before = reads;
  for (let each = 2; each < 100; each++) source.set(each);
  expect(held()).toBe(1);
  expect(reads).toBe(before);
  const wokenBefore = woken;
  visible.set(true);
  expect(held()).toBe(99);
  expect(woken - wokenBefore).toBe(1);
});

test("a source with no value yet is followed while hidden, so a view brought up hidden has its data", () => {
  const source = signal<number>();
  const held = freezeWhileHidden(() => source(), () => false);
  expect(held()).toBeUndefined();
  source.set(5);
  expect(held()).toBe(5);
  source.set(6);
  expect(held()).toBe(5);
});
