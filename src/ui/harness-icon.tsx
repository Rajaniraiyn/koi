// The one place a harness gets its mark. Every surface (pickers, palette, settings, session and subagent rows) asks
// `harnessIcon`, so a harness is drawn the same everywhere and a new one needs no per-surface case.
//
// Known harnesses have their brand mark; any other (an ACP agent Koi has no mark for) gets its name's initial, drawn
// as strokes in currentColor so it follows the text colour in light and dark and stays crisp from 12 to 24 px.
// `HarnessIcon` draws the mark where a surface wants an element rather than an icon string.
import { Icon } from "./glyph";
import { Claude, OpenAI, OpenCode } from "./icons";
import { iconSize } from "./scale";

/** Brand marks by harness id. */
const brands: Readonly<Record<string, string>> = {
  "claude-code": Claude,
  codex: OpenAI,
  opencode: OpenCode,
};

/** Capital letters as strokes in a 24 box (a 12 by 16 cap height centred), each path one pen. */
const letters: Readonly<Record<string, string>> = {
  A: "M6 20 12 4l6 16M8.2 14.5h7.6",
  B: "M7 4v16h5.5a4 4 0 0 0 0-8H7m0 0h5a4 4 0 0 0 0-8H7",
  C: "M18 7.5A6.5 6.5 0 0 0 12 4a7 8 0 0 0 0 16 6.5 6.5 0 0 0 6-3.5",
  D: "M7 4v16h4a8 8 0 0 0 0-16H7",
  E: "M18 4H7v16h11M7 12h9",
  F: "M18 4H7v16M7 12h9",
  G: "M18 7.5A6.5 6.5 0 0 0 12 4a7 8 0 0 0 0 16 6 6 0 0 0 6-6v-1.5h-5",
  H: "M7 4v16M17 4v16M7 12h10",
  I: "M8 4h8M8 20h8M12 4v16",
  J: "M16 4v11a5 5 0 0 1-5 5 5 5 0 0 1-4-2",
  K: "M7 4v16M17 4 7 13l10 7",
  L: "M7 4v16h11",
  M: "M6 20V4l6 9 6-9v16",
  N: "M7 20V4l10 16V4",
  O: "M12 4a6 8 0 1 0 .01 0Z",
  P: "M7 20V4h5.5a4.5 4.5 0 0 1 0 9H7",
  Q: "M12 4a6 8 0 1 0 .01 0ZM14 16l4 5",
  R: "M7 20V4h5.5a4.5 4.5 0 0 1 0 9H7m5 0 5 7",
  S: "M17.5 7A5.5 4 0 0 0 12 4a4.5 4 0 0 0 0 8 4.5 4 0 0 1 0 8 5.5 4 0 0 1-5.5-3",
  T: "M6 4h12M12 4v16",
  U: "M7 4v10a5 6 0 0 0 10 0V4",
  V: "M6 4l6 16 6-16",
  W: "M5 4l3.5 16L12 9l3.5 11L19 4",
  X: "M6 4l12 16M18 4 6 20",
  Y: "M6 4l6 8 6-8M12 12v8",
  Z: "M6 4h12L6 20h12",
};

const svg = (body: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`)}`;

/** An agent with no name to draw an initial from: a rounded screen with a prompt caret and a cursor line. */
const generic: string = svg("<rect x='3' y='4' width='18' height='16' rx='4'/><path d='m8 10 3 2.5L8 15M13.5 15H16.5'/>");

const initials = new Map<string, string>();

/** The mark of the first letter or digit-free character of `name` in A-Z, else the generic agent mark. */
const initialMark = (name: string) => {
  const initial = name.match(/[a-z]/i)?.[0].toUpperCase();
  if (!initial) return generic;
  const known = initials.get(initial);
  if (known) return known;
  const mark = svg(`<path d='${letters[initial]}'/>`);
  initials.set(initial, mark);
  return mark;
};

/**
 * The mark of the harness `id` (`"claude-code"`, `"codex"`, `"opencode"`, or an ACP agent's id). `name` (its label)
 * supplies the initial for a harness without a brand mark; without either, a generic agent glyph.
 */
export const harnessIcon = (id: string, name?: string): string => brands[id] ?? initialMark(name ?? id);

/** Whether `harnessIcon(id)` is the harness's own brand mark, not a fallback. */
export const hasBrandIcon = (id: string): boolean => Object.hasOwn(brands, id);

/**
 * A harness's mark as an element, `size` points (inline by default), in the text colour unless `class` says otherwise.
 * No `harness` (a run whose harness nobody recorded) draws the generic agent mark.
 */
export function HarnessIcon(props: { harness?: string; name?: string; size?: number; class?: string; label?: string }) {
  return <Icon icon={props.harness ? harnessIcon(props.harness, props.name) : generic} size={props.size ?? iconSize.inline} label={props.label} class={props.class ?? "text-muted-foreground"} />;
}
