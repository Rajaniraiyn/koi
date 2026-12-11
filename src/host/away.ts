// What a host or a mirror lets go while the app is out of sight (`lifecycle() === "background"`: hidden, minimized, another
// app in front on a phone) and takes up again when it shows. One effect serves every holder; a holder is kept weakly, so a
// host a test or a closed connection dropped is not kept alive here.
import { effect, lifecycle, untracked } from "nsh";

/** Something that holds more than it needs while the app is seen: `rest(true)` lets that go, `rest(false)` takes up what the views need again. */
export type Resting = { rest(away: boolean): void };

const holders = new Set<WeakRef<Resting>>();
let away = false;

/** Tells every holder the app is `gone` from sight, or back. */
export function restAll(gone: boolean) {
  away = gone;
  for (const ref of holders) {
    const holder = ref.deref();
    if (holder) holder.rest(gone);
    else holders.delete(ref);
  }
}

/** Has `holder` rest while the app is out of sight, from now on (at once if it is now). */
export function restWhenAway(holder: Resting) {
  holders.add(new WeakRef(holder));
  if (away) holder.rest(true);
}

effect(() => {
  const gone = lifecycle() === "background";
  untracked(() => restAll(gone));
});
