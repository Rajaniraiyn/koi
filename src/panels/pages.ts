// The browser pages kept mounted while not in front, across every conversation: one least-recently-shown list, not a
// window of conversations. A page is a native web view (WebKit, a process of its own, its history), so how many stay is
// a budget (`budgetsFor(host).parkedPages`, by where the data comes from); the others are data (their address, `pages`
// in `browser.tsx`) and are built again, at their address, when shown. A page in front is always mounted, kept or not.
import { signal, untracked } from "nsh";
import type { Where } from "./kind";

/** A page kept: the panel's key in its conversation's layout, and the conversation it belongs to. */
export type KeptPage = { key: string; at: Where };

const recent = signal<readonly KeptPage[]>([]);

/** Notes that the page at `key` of `at` was shown, so it is the last to go. `limit` is how many stay: older ones are let go. */
export function shown(page: KeptPage, limit: number) {
  untracked(() => recent.update((all) => (all.at(-1)?.key === page.key ? all : [...all.filter((each) => each.key !== page.key), page].slice(-limit))));
}

/** The pages kept, the least recent first: at most the last `limit` shown. Reads reactively. */
export const kept = (limit: number): readonly KeptPage[] => recent().slice(-limit);
