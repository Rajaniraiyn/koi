// Prompt history, as a shell's: Up at the very start of the text recalls the
// prompts sent before, Down at its very end walks back to what was being typed
// (T3 Code's position: the recalled prompt counts as recalled only while the
// composer still shows it as it was).
import { signal } from "nsh";

export function promptRecall(options: {
  /** The prompts sent before, oldest first. */
  history: () => readonly string[] | undefined;
  draft: () => string;
  /** Shows `text` in the composer, the caret at `caret`. */
  show: (text: string, caret: "start" | "end") => void;
}) {
  const recalled = signal<number | null>(null);
  /** The recalled prompt's index, while the composer still shows that prompt. */
  const walking = () => {
    const at = recalled();
    return at !== null && options.draft() === options.history()?.[at] ? at : null;
  };
  /** What was typed before the first Up, which Down past the newest brings back. */
  let typed = "";
  return {
    walking,
    recall(step: -1 | 1) {
      const history = options.history() ?? [];
      const from = walking();
      if (from === null) typed = options.draft();
      const at = (from ?? history.length) + step;
      if (at < 0) return;
      const past = at >= history.length;
      recalled.set(past ? null : at);
      // Up leaves the caret at the start, so Up again goes further back; Down at the end.
      options.show(past ? typed : history[at], step < 0 ? "start" : "end");
    },
  };
}
