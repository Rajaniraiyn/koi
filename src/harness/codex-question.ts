// Codex's `item/tool/requestUserInput` as Koi's questions, and the user's answers as the response it takes.
import type { ToolRequestUserInputParams, ToolRequestUserInputResponse } from "./codex-protocol/v2";
import type { Answers, Question } from "./question";

/** Codex's question ids are the keys of its answers, so they are Koi's too. A question with no options takes typed text. */
export function codexQuestions({ questions }: Pick<ToolRequestUserInputParams, "questions">): Question[] {
  return questions.map(({ id, header, question, options, isOther, isSecret }) => ({
    id,
    header: header || question,
    question,
    options: (options ?? []).map(({ label, description }) => ({ label, ...(description ? { description } : {}) })),
    multiSelect: false,
    allowCustom: !options?.length || isOther,
    required: true,
    ...(isSecret ? { secret: true } : {}),
  }));
}

/** Codex takes each answer as an array of strings under its question's id. */
export function codexAnswers(answers: Answers): ToolRequestUserInputResponse {
  return { answers: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answers: Array.isArray(answer) ? answer : [answer] }])) };
}
