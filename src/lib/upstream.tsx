// Koi's stand-ins for what NSH does not do yet. Each names its entry in the ledger of NSH issues
// (/var/tmp/koi-refs/sweep/nsh-upstream.md, "Not yet filed"); once NSH does it, delete the stand-in and use NSH's.
import { cleanup, signal, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";

/** A spring's constants (`structural`, src/ui/motion.ts). */
type Spring = { stiffness: number; damping: number; mass: number };

/**
 * A number stepped on `spring` once per display frame from JS, for a layout that must be laid out again on the way (a
 * `Reflows` column's width).
 *
 * Ledger: "requestAnimationFrame's time is when the callback runs, not the frame's". The time a callback gets is
 * `performance.now()` as the engine thread reaches it, so two frames 16.7 ms apart can read 9 and 24 ms: stepped by
 * that, the motion lurches although no frame was dropped. It steps whole display frames instead: the elapsed time
 * rounded to the frame period it learns from the callbacks (a dropped frame still counts, so it never runs late).
 *
 * `onFrame` hears each frame's value; `go` (re)targets it: from `from` at rest (as of `since`), else from where it is at
 * its speed, so a reversal mid-way is smooth. `onRest` runs once it settles on its target. Each frame is a layout: keep what it moves to
 * a pane's width.
 */
export function frameSpring(spring: Spring, options: { onFrame: (value: number) => void; onRest: () => void }) {
  const { stiffness, damping, mass } = spring;
  let value = 0;
  let velocity = 0;
  let target = 0;
  let request: number | undefined;
  let last: number | undefined;
  /** The display's frame period, learned from the callbacks' spacing (60 Hz until then). */
  let period = 1000 / 60;
  const advance = (ms: number) => {
    // Semi-implicit Euler in 1 ms steps: stable for this spring, and close enough to land on its curve.
    for (let step = 0; step < Math.round(ms); step++) {
      velocity += (-stiffness * (value - target) - damping * velocity) / mass / 1000;
      value += velocity / 1000;
    }
  };
  const frame = (time: number) => {
    const elapsed = last === undefined ? period : time - last;
    last = time;
    // A callback near one period late or early is the next frame; only a gap of whole periods is a dropped frame.
    if (elapsed > period * 0.6 && elapsed < period * 1.4) period = period * 0.9 + elapsed * 0.1;
    const frames = Math.min(4, Math.max(1, Math.round(elapsed / period)));
    advance(frames * period);
    const resting = Math.abs(value - target) < 0.5 && Math.abs(velocity) < 10;
    if (resting) value = target;
    options.onFrame(value);
    if (resting) {
      request = undefined;
      last = undefined;
      velocity = 0;
      options.onRest();
      return;
    }
    request = requestAnimationFrame(frame);
  };
  return {
    /** `since`: when the motion it joins began (`performance.now()`), so its first frame catches up to it. */
    go(to: number, from: number, since?: number) {
      if (request === undefined) {
        value = from;
        last = since;
      }
      target = to;
      request ??= requestAnimationFrame(frame);
    },
    moving: () => request !== undefined,
    /** Stops it where it is, with no further frame and no `onRest`. */
    stop() {
      cancelAnimationFrame(request);
      request = undefined;
      last = undefined;
      velocity = 0;
    },
  };
}

/** What a glide moves on: its spring, how long it takes to settle, and by how much it changes the panes' width when its
 * caller knows (the sidebar's slide: its own width), so a column starts with the frames rather than once laid out. */
type Glide = { spring: Spring; settle: number; widens?: number };
const columns = new Set<(glide: Glide) => void>();

/** A glide starts (`glide`, src/ui/motion.ts): every `Reflows` column holds its width in the glide's commit, then follows
 * its room on the glide's spring. Call it with the commit's `configureNext`. */
export function followGlide(glide: Glide) {
  for (const hold of columns) hold(glide);
}

/**
 * A column of text that a glide resizes: its room (this view) takes its new frame on the glide, while the column inside
 * keeps the width it had in the glide's commit and then follows the room's new width frame by frame on the same spring,
 * laid out each frame, so its lines break anew as it goes (as AppKit's split views reflow) and it is never set at its end
 * width before the room gets there. The room clips it.
 *
 * Ledger: "LayoutAnimation: a frame that narrows shows its text already set for the end". A layout animation lays the
 * end state out once and springs the frames, so a pane that narrows shows its text in its end lines from the first frame
 * beside an empty strip, its paragraphs clipped while their frames catch up, and the transcript re-pinned to its end
 * under them; nothing on the UI thread can drive a width. The frames stay NSH's glide (smooth whatever JS does); only the
 * column's width is JS's, so a late frame (a garbage collection) holds the text a frame, never the edge. When NSH can
 * reflow a subtree each frame of a layout animation, this goes and `class` goes on the room's child.
 */
export function Reflows(props: { class?: string; children: JSX.Element }) {
  /** The column's width while it follows its room; none at rest, where it fills the room. */
  const held = signal<number>();
  /** The room's width as last laid out. */
  let room = 0;
  let follow: ReturnType<typeof frameSpring> | undefined;
  let release: ReturnType<typeof setTimeout> | undefined;
  /** When the glide it holds for began: the room's frame springs from its first frame, so the column starts there too. */
  let began = 0;
  const hold = ({ spring, settle, widens }: Glide) => {
    if (!room) return;
    began = performance.now();
    follow ??= frameSpring(spring, { onFrame: held.set, onRest: () => held.set(undefined) });
    // Where the text is now: the room's width, or mid-follow, where the last frame left it.
    const from = untracked(held) ?? room;
    held.set(from);
    // Told how far, it moves from the next frame; its new layout retargets it (`onLayout`) if the room went elsewhere.
    if (widens) follow.go(room + widens, from, began);
    // A glide that leaves this room as wide as it was gives nothing to follow: let go once it would have settled.
    clearTimeout(release);
    release = setTimeout(() => {
      if (!follow?.moving()) held.set(undefined);
    }, settle);
  };
  columns.add(hold);
  cleanup(() => {
    columns.delete(hold);
    follow?.stop();
    clearTimeout(release);
  });
  return (
    <View
      class={`overflow-hidden ${props.class ?? ""}`}
      onLayout={({ bounds }) => {
        const was = room;
        room = bounds.size.width;
        const from = untracked(held);
        if (from !== undefined && room !== was) follow?.go(room, from, began);
      }}
    >
      <View class="flex-1" style={held() === undefined ? undefined : { width: held(), flexShrink: 0, alignSelf: "flex-start" }}>
        {props.children}
      </View>
    </View>
  );
}
