// Claude's `AskUserQuestion` tool input as Koi's questions, and the user's answers as the input `canUseTool` returns.
import { z } from "zod";
import type { Answers, Question } from "./question";

const inputSchema = z.looseObject({
  questions: z.array(z.object({
    question: z.string(),
    header: z.string().optional(),
    options: z.array(z.object({ label: z.string(), description: z.string().optional(), preview: z.string().optional() })).optional(),
    multiSelect: z.boolean().optional(),
  })),
});

/** What the tool asks, with an "other" answer (Claude adds it itself) for each; none when the input is not the tool's. */
export function claudeQuestions(input: unknown): Question[] {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return [];
  return parsed.data.questions.map(({ question, header, options, multiSelect }, index) => ({
    id: `q${index}`,
    header: header || question,
    question,
    options: (options ?? []).map(({ label, description, preview }) => ({ label, ...(description ? { description } : {}), ...(preview ? { preview } : {}) })),
    multiSelect: multiSelect === true,
    allowCustom: true,
    required: true,
  }));
}

/** The tool's input with its `answers`: each question's text maps to the labels chosen (or text typed), several joined by ", ". */
export function claudeInput(input: Record<string, unknown>, questions: readonly Question[], answers: Answers) {
  const joined = questions.flatMap(({ id, question }) => {
    const answer = answers[id];
    return answer === undefined ? [] : [[question, Array.isArray(answer) ? answer.join(", ") : answer] as const];
  });
  return { ...input, answers: Object.fromEntries(joined) };
}
