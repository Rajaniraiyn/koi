// Up at the very start recalls earlier prompts, Down at the very end walks back to what was typed.
import { signal } from "nsh";

export type RecallPrompt = string | { text(): Promise<string | undefined> };

export function promptRecall(options: {
  history: () => readonly RecallPrompt[] | undefined;
  older?: () => Promise<void>;
  draft: () => string;
  show: (text: string, caret: "start" | "end") => void;
}) {
  const recalled = signal<{ prompt: RecallPrompt; text: string; distance: number }>();
  const walking = () => {
    const at = recalled();
    const history = options.history();
    return at && history && options.draft() === at.text && history.at(-at.distance) === at.prompt ? at.distance : undefined;
  };
  let typed = "";
  let request = 0;
  return {
    walking,
    cancel() { request++; },
    recall(step: -1 | 1) {
      const asked = ++request;
      const draft = options.draft();
      const from = walking();
      if (from === undefined) typed = draft;
      const distance = (from ?? 0) - step;
      if (distance < 0) return;
      if (distance === 0) {
        recalled.set(undefined);
        options.show(typed, "end");
        return;
      }
      function read(prompt: RecallPrompt) {
        const show = (text: string | undefined) => {
          if (text === undefined || asked !== request || options.draft() !== draft || options.history()?.at(-distance) !== prompt) return;
          recalled.set({ prompt, text, distance });
          // Up leaves the caret at the start, so Up again goes further back.
          options.show(text, step < 0 ? "start" : "end");
        };
        if (typeof prompt === "string") show(prompt);
        else void prompt.text().then(show).catch(() => {});
      }
      const prompt = options.history()?.at(-distance);
      if (prompt !== undefined) read(prompt);
      else if (step < 0 && options.older) {
        void options.older().then(() => {
          const older = options.history()?.at(-distance);
          if (asked === request && older !== undefined) read(older);
        }).catch(() => {});
      }
    },
  };
}
