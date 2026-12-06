// Up at the very start recalls earlier prompts, Down at the very end walks back to what was typed.
import { signal } from "nsh";

export function promptRecall(options: {
  history: () => readonly string[] | undefined;
  draft: () => string;
  show: (text: string, caret: "start" | "end") => void;
}) {
  const recalled = signal<number | null>(null);
  const walking = () => {
    const at = recalled();
    return at !== null && options.draft() === options.history()?.[at] ? at : null;
  };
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
