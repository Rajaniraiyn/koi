// What a published list of messages changed from the list before it. A chat that streams knows which replies it replaced
// (`chat-state.ts`); a view that groups the list (`conversation/turns.ts`) asks, so it regroups those replies and not the
// whole list. A list nobody registered (a restore, a reply that went) has no change: it is read whole.

export type Change<T> = {
  /** The list this one went on from. */
  from: readonly T[];
  /** The places in this list of the replies replaced or appended: every other place holds the reply it held in `from`. */
  places: ReadonlySet<number>;
};

const changes = new WeakMap<readonly object[], Change<never>>();

/** Says that `next` is `from` with the replies at `places` replaced or appended. */
export function noteChange<T extends object>(next: readonly T[], change: Change<T>) {
  changes.set(next, change as Change<never>);
}

/** What `list` changed from the list before it, if that was told. */
export function changeOf<T extends object>(list: readonly T[]): Change<T> | undefined {
  return changes.get(list) as Change<T> | undefined;
}
