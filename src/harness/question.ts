// The one shape of "the agent asks the user something", whatever the agent calls it: Codex's `requestUserInput`, Claude's
// `AskUserQuestion`, an ACP form elicitation. An adapter turns its agent's request into `Question`s and the user's
// `Answers` back into what the agent expects; everything between (the host's pending request, the UI message part, the
// card) sees only this.
import { z } from "zod";

export const questionOptionSchema = z.object({
  label: z.string(),
  description: z.string().optional(),
  /** Content shown while the option is focused: a mockup or snippet that helps compare options. */
  preview: z.string().optional(),
});

export const questionSchema = z.object({
  /** Unique within its request; the key of its answer. */
  id: z.string(),
  /** A short label for the question. */
  header: z.string(),
  question: z.string(),
  /** None: the answer is free text. */
  options: z.array(questionOptionSchema),
  multiSelect: z.boolean(),
  /** The fewest and most options a multi-select answer takes. */
  minSelections: z.number().int().positive().optional(),
  maxSelections: z.number().int().positive().optional(),
  /** The user may type an answer that is none of the options (always true for a question with no options). */
  allowCustom: z.boolean(),
  /** An answer is needed; else it may be skipped. */
  required: z.boolean(),
  /** The answer is a secret: typed masked, and kept off the transcript. */
  secret: z.boolean().optional(),
});

export type Question = z.infer<typeof questionSchema>;
export type QuestionOption = Question["options"][number];

/** One option's label, or the text typed (one answer); several options' labels (`multiSelect`). */
export const answersSchema = z.record(z.string(), z.union([z.string(), z.array(z.string())]));
export type Answers = z.infer<typeof answersSchema>;

/** What the user did with a request: answered it, or cancelled it (skipped it, stopped the turn, or it went away). */
export type QuestionReply = { answers: Answers } | { cancelled: true };
export const cancelled = { cancelled: true } as const satisfies QuestionReply;

/** A request as a transcript part (`data-question`, keyed by the request's id). Answers of a `secret` question are not kept. */
export const questionStateSchema = z.object({
  questions: z.array(questionSchema).min(1),
  status: z.enum(["pending", "answered", "cancelled"]),
  /** Who asks, when it is a subagent: its run's name. */
  agent: z.string().optional(),
  answers: answersSchema.optional(),
});
export type QuestionState = z.infer<typeof questionStateSchema>;

/** A question that takes typed text: no options. */
export const isFreeText = (question: Question) => question.options.length === 0;

/**
 * The answers as the questions take them, or why they cannot be: every key a question's, each value a label (or, where
 * `allowCustom`, any text) of its kind, every required question answered. An unanswered optional one is left out.
 */
export function checkAnswers(questions: readonly Question[], given: Answers): { answers: Answers } | { error: string } {
  const known = new Set(questions.map(({ id }) => id));
  const stray = Object.keys(given).find((id) => !known.has(id));
  if (stray !== undefined) return { error: `No question "${stray}"` };
  const answers: Answers = {};
  for (const question of questions) {
    const raw = Object.hasOwn(given, question.id) ? given[question.id] : undefined;
    const values = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((value) => value.trim()).filter(Boolean);
    if (!values.length) {
      if (question.required) return { error: `"${question.header}" needs an answer` };
      continue;
    }
    if (!question.multiSelect && values.length > 1) return { error: `"${question.header}" takes one answer` };
    const labels = new Set(question.options.map(({ label }) => label));
    if (!isFreeText(question) && !question.allowCustom && !values.every((value) => labels.has(value))) return { error: `"${question.header}" is not one of its options` };
    if (question.minSelections && values.length < question.minSelections) return { error: `"${question.header}" needs at least ${question.minSelections} choices` };
    if (question.maxSelections && values.length > question.maxSelections) return { error: `"${question.header}" takes at most ${question.maxSelections} choices` };
    answers[question.id] = question.multiSelect ? [...new Set(values)] : values[0];
  }
  return { answers };
}

/** `answers` as a transcript keeps them: the answers of secret questions left out. */
export function publicAnswers(questions: readonly Question[], answers: Answers): Answers {
  const secret = new Set(questions.filter((question) => question.secret).map(({ id }) => id));
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !secret.has(id)));
}

/** An answer as one line of text: several joined by commas. */
export const answerText = (answer: string | string[] | undefined) => (Array.isArray(answer) ? answer.join(", ") : (answer ?? ""));
