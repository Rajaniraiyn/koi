// An ACP form elicitation (`elicitation/create`, both protocol versions) as Koi's questions, and the user's answers as the
// content it takes. A form with a field Koi cannot ask is refused whole, as no partial form is a valid answer.
import type { Answers, Question, QuestionOption } from "./question";

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** How a field's answer goes back: the value of a chosen label, text as it is, or a number or boolean parsed. */
type Field =
  | { kind: "text" }
  | { kind: "number"; integer: boolean }
  | { kind: "boolean" }
  | { kind: "choice"; values: Map<string, string> }
  | { kind: "multi"; values: Map<string, string> };

type Choices = { options: QuestionOption[]; values: Map<string, string> };

/** Options from `entries` (`{ const, title, description }` or plain strings), their labels made distinct. */
function choices(entries: unknown, titled: boolean): Choices | undefined {
  if (!Array.isArray(entries) || !entries.length) return undefined;
  const items: { value: string; title: string; description?: string }[] = [];
  for (const entry of entries) {
    const each = titled ? record(entry) : undefined;
    const value = titled ? each?.const : entry;
    if (typeof value !== "string") return undefined;
    items.push({ value, title: text(each?.title) ?? (text(value) ?? JSON.stringify(value)), description: text(each?.description) });
  }
  const counts = new Map<string, number>();
  for (const { title } of items) counts.set(title, (counts.get(title) ?? 0) + 1);
  const options = items.map(({ value, title, description }) => ({ label: counts.get(title) === 1 ? title : `${title} (${value})`, description, value }));
  if (new Set(options.map(({ label }) => label)).size !== options.length) return undefined;
  return {
    options: options.map(({ label, description }) => ({ label, ...(description ? { description } : {}) })),
    values: new Map(options.map(({ label, value }) => [label, value])),
  };
}

function fieldOf(property: Json): { field: Field; options: QuestionOption[]; min?: number; max?: number } | undefined {
  switch (property.type) {
    case "string": {
      // A null `enum` or `oneOf` is an omitted one.
      const listed = property.oneOf ?? property.enum ?? undefined;
      if (listed === undefined) return { field: { kind: "text" }, options: [], min: typeof property.minLength === "number" ? property.minLength : undefined };
      const found = choices(listed, Array.isArray(property.oneOf));
      return found && { field: { kind: "choice", values: found.values }, options: found.options };
    }
    case "array": {
      const items = record(property.items);
      const found = items?.type === "string" ? choices(items.enum, false) : items && items.type === undefined ? choices(items.anyOf, true) : undefined;
      if (!found) return undefined;
      return {
        field: { kind: "multi", values: found.values }, options: found.options,
        min: typeof property.minItems === "number" ? property.minItems : undefined,
        max: typeof property.maxItems === "number" ? property.maxItems : undefined,
      };
    }
    case "boolean":
      return { field: { kind: "boolean" }, options: [{ label: "Yes" }, { label: "No" }] };
    case "number": case "integer":
      return { field: { kind: "number", integer: property.type === "integer" }, options: [] };
    default:
      return undefined;
  }
}

/** `answer` as the field's content value; none when it does not fit the field. */
function contentOf(field: Field, answer: string | string[] | undefined): string | number | boolean | string[] | undefined {
  if (answer === undefined) return undefined;
  const one = Array.isArray(answer) ? answer[0] : answer;
  switch (field.kind) {
    case "text": return one;
    case "boolean": return one === "Yes" ? true : one === "No" ? false : undefined;
    case "number": {
      const parsed = one?.trim() ? Number(one) : Number.NaN;
      return Number.isFinite(parsed) && (!field.integer || Number.isInteger(parsed)) ? parsed : undefined;
    }
    case "choice": return one === undefined ? undefined : field.values.get(one);
    case "multi": {
      const values = (Array.isArray(answer) ? answer : [answer]).flatMap((label) => field.values.get(label) ?? []);
      return values;
    }
  }
}

export type Elicitation = {
  questions: Question[];
  /** The response content for `answers`; none when a required field has no valid answer. */
  content(answers: Answers): Record<string, string | number | boolean | string[]> | undefined;
};

/** The form `requestedSchema` describes (`message` explains it); none when it holds a field Koi cannot ask. */
export function parseElicitation(requestedSchema: unknown, message: string): Elicitation | undefined {
  const schema = record(requestedSchema);
  const properties = Object.entries(record(schema?.properties) ?? {});
  if (!properties.length) return undefined;
  const required = new Set(Array.isArray(schema?.required) ? schema.required.filter((key): key is string => typeof key === "string") : []);
  const fields = new Map<string, Field>();
  const questions: Question[] = [];
  for (const [id, value] of properties) {
    const property = record(value);
    const parsed = property && fieldOf(property);
    if (!property || !parsed) return undefined;
    fields.set(id, parsed.field);
    const kind = parsed.field.kind;
    const multi = kind === "multi";
    questions.push({
      id,
      header: text(property.title) ?? id,
      question: text(property.description) ?? message,
      options: parsed.options,
      multiSelect: multi,
      // Only text and numbers are typed in; a choice is one of its options.
      allowCustom: kind === "text" || kind === "number",
      required: required.has(id) || (parsed.min !== undefined && parsed.min > 0),
      ...(multi && parsed.min && parsed.min > 1 ? { minSelections: parsed.min } : {}),
      ...(multi && parsed.max ? { maxSelections: parsed.max } : {}),
    });
  }
  return {
    questions,
    content(answers) {
      const content: Record<string, string | number | boolean | string[]> = {};
      for (const [id, field] of fields) {
        const value = contentOf(field, Object.hasOwn(answers, id) ? answers[id] : undefined);
        if (value !== undefined) content[id] = value;
        else if (required.has(id)) return undefined;
      }
      return content;
    },
  };
}
