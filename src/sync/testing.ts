// Test helpers: waiting for a condition, and the echo harness.
import { signal } from "nsh";
import { expect } from "nsh/test";
import type { Pairing, PairingStore } from "./paired";
export { echoHarnesses } from "../harness/echo";

export const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};

/** Pairings kept in memory: `saved` is every list set; the kept ones load at once, or when `load` is called with `later`. */
export function memoryStore(kept: Pairing[] = [], later = false) {
  const value = signal<Pairing[]>([]);
  const saved: Pairing[][] = [];
  let load = () => {};
  const loaded = new Promise<void>((resolve) => (load = () => (value.set(kept), resolve())));
  if (!later) load();
  const store: PairingStore = Object.assign(() => value(), { set: (next: Pairing[]) => (value.set(next), void saved.push(next)), loaded });
  return { store, saved, load };
}
