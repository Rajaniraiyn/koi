import { cleanup, keyboardFrame, Overlay, safeArea, signal, Text, token, windowSize } from "nsh";
import { Toast, ToastManager, ToastStack } from "nsh/base";
import { Icon } from "./glyph";
import { sidebarDocked, sidebarWidth } from "./sidebar-layout";
import { Surface } from "./material";
import { controlHeight, iconSize } from "./scale";
import { paced } from "./motion";
import { type } from "./type";
import { conventions } from "../lib/traits";
import * as icon from "./icon";

type Tone = "error";

const toastTimeout: Record<Tone | "done", number> = { done: 2000, error: 5000 };

// The manager's phases (entering, shown, leaving) end at moments it does not report (nsh-upstream.md, "ToastManager has
// no next deadline"), so they are kept here beside it, from the durations it is given: one timeout waits for the
// earliest and advances it then. No toast, no timer; nothing on screen counts down, so nothing animates per frame.
const motion = { duration: 400, exitDuration: 200 };
const manager = new ToastManager(motion);
const entries = signal(manager.visible(3));
/** The stack is open (hovered, focused): shown toasts' timeouts stand still. */
let paused = false;
/** Each mounted toast's next phase change: `due` (ms, `performance.now()`), or, shown while paused, the time it has `left`. */
const phases = new Map<string, { timeout: number; due: number; left?: number }>();
let timer: ReturnType<typeof setTimeout> | undefined;
let next = 0;

const show = () => entries.set(manager.visible(3));

/** Waits for the earliest phase change, or for nothing when none is due. */
function arm() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  const due = Math.min(...[...phases.values()].map((phase) => phase.due));
  // A moment the manager has not reached yet (its clock a hair behind) is looked at again a frame on.
  if (Number.isFinite(due)) timer = setTimeout(step, Math.max(due - performance.now(), 16));
}

/** Brings the manager to now and the phases with it. */
function step() {
  const now = performance.now();
  const { changed, presented, ending, removed } = manager.advance(paused);
  for (const id of presented) {
    const phase = phases.get(id);
    if (phase) Object.assign(phase, paused ? { due: Infinity, left: phase.timeout } : { due: now + phase.timeout });
  }
  for (const id of ending) phases.set(id, { timeout: 0, due: now + motion.exitDuration });
  for (const { id } of removed) phases.delete(id);
  if (changed) show();
  arm();
}

function dismiss(id: string) {
  if (manager.dismiss(id)) phases.set(id, { timeout: 0, due: performance.now() + motion.exitDuration });
  show();
  arm();
}

/** Opening the stack holds the shown toasts' timeouts where they are; closing it lets them run on. */
function pause(expanded: boolean) {
  if (expanded === paused) return;
  step();
  paused = expanded;
  const now = performance.now();
  const shown = new Set(manager.entries().filter((entry) => entry.status === "present").map((entry) => entry.id));
  for (const [id, phase] of phases) {
    if (!shown.has(id) || !Number.isFinite(phase.timeout)) continue;
    if (expanded) Object.assign(phase, { left: phase.due - now, due: Infinity });
    else Object.assign(phase, { due: now + (phase.left ?? phase.timeout), left: undefined });
  }
  arm();
}

/** Shows `text` for two seconds; an error for five. */
export function notify(text: string, options?: { tone?: Tone }) {
  // The id carries the tone: the manager keeps only the text.
  const tone = options?.tone ?? "done";
  const id = `${tone}-${next++}`;
  manager.push(id, text, { timeout: toastTimeout[tone] });
  phases.set(id, { timeout: toastTimeout[tone], due: performance.now() + motion.duration });
  show();
  arm();
}

// Where the OS shows notices from the bottom (Android's snackbar), they rise there; elsewhere a banner from the top.
const snackbar = conventions.toast === "bottom";

/** The docked composer's resting height (its field and its controls' row, in the pane's margins), which a snackbar
 * rises above; `--control` follows the input, so it is a finger's after a touch. */
const composerHeight = () => 2 * token("control") + 4 * token("pane-inset");

function pane() {
  const width = windowSize().width;
  const left = sidebarDocked() ? sidebarWidth() : 0;
  return { left, width: width - left };
}

/** Centred on the pane, at most a drawer wide; at the top, two controls down to clear a title bar. */
function place() {
  const inset = token("pane-inset");
  const { left, width } = pane();
  const wide = Math.min(token("drawer-width"), width - 2 * inset);
  const x = left + Math.max(inset, (width - wide) / 2);
  return snackbar
    ? { left: x, width: wide, bottom: safeArea().bottom + keyboardFrame().height + composerHeight() }
    : { left: x, width: wide, top: safeArea().top + 2 * token("control") };
}

export function Toasts() {
  cleanup(() => {
    clearTimeout(timer);
    timer = undefined;
  });
  return (
    <If when={entries().length}>
      <Overlay style={place()}>
        <ToastStack
          placement={snackbar ? "bottomCenter" : "topCenter"}
          class="w-full"
          // Android uses this prop for system Back as well. A timed snackbar must not take Back from a page.
          closeOnEscape={!snackbar}
          onExpandedChange={({ expanded }) => pause(expanded)}
          onCancel={() => {
            const newest = entries().at(-1);
            if (newest) dismiss(newest.id);
          }}
        >
          <Each of={entries()} key={(entry) => entry.id}>
            {(entry) => {
              const text = () => String(entry().value);
              const error = () => entry().id.startsWith("error-");
              return (
                <Toast
                  transitionStatus={entry().status}
                  accessibilityLabel={text()}
                  onDismissRequest={() => dismiss(entry().id)}
                  swipeDirection={snackbar ? "down" : "up"}
                  // It comes from the edge it lives on and is swiped back to (Emil Kowalski: a toast enters and leaves
                  // the same way, so the swipe feels like where it belongs), eased out over `paced.morph`; it leaves
                  // faster, fading as it shrinks a little. The stack moves the others on nsh's critically damped
                  // springs. Under the finger it follows 1:1 (`swipingClass`); reduced motion shows and hides it at once.
                  class={`w-full transition ${paced.morph} ease-out motion-reduce:transition-none`}
                  startingClass={snackbar ? "opacity-0 translate-y-4" : "opacity-0 -translate-y-4"}
                  endingClass={`opacity-0 scale-95 ${paced.state}`}
                  swipingClass="transition-none"
                >
                  <Surface kind="popover" class={`${controlHeight} flex-row items-center gap-2 rounded-(--radius) px-(--space-inset) py-2`}>
                    <Icon icon={error() ? icon.alert : icon.check} size={iconSize.inline} label={error() ? "Error" : undefined} class={error() ? "text-destructive" : "text-up"} />
                    <Text class={`shrink ${type.label} text-popover-foreground`}>{text()}</Text>
                  </Surface>
                </Toast>
              );
            }}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
