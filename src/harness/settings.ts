import { z } from "zod";

export const efforts = [
  { id: "provider-default", label: "Harness default" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
] as const;
export const effortSchema = z.enum(efforts.map(({ id }) => id));
export type Effort = (typeof efforts)[number]["id"];

type Field = { id: string; label: string; detail?: string };
export type HarnessOption = Field & (
  | { kind: "switch"; default?: boolean }
  | { kind: "choice"; choices: readonly { id: string; label: string }[] }
  | { kind: "number"; min: number; max: number }
  | { kind: "text"; schema: z.ZodType<string> }
  | { kind: "json"; schema?: z.ZodType<OptionValue> }
);

const jsonOption = z.union([z.record(z.string(), z.json()), z.array(z.json())]);
export const optionsSchema = z.record(z.string(), z.union([z.boolean(), z.number(), z.string(), jsonOption]));
export type HarnessOptions = z.infer<typeof optionsSchema>;
export type OptionValue = HarnessOptions[string];

export function optionSchema(field: HarnessOption): z.ZodType<OptionValue> {
  switch (field.kind) {
    case "switch": return z.boolean();
    case "choice": return z.string().refine((value) => field.choices.some(({ id }) => id === value));
    case "number": return z.number().int().min(field.min).max(field.max);
    case "text": return field.schema;
    case "json": return field.schema ?? jsonOption;
  }
}

/** JSON-safe controls advertised by the runtime, with its IDs and current values. */
type NativeField = Field & { category?: string };
export type NativeOption = NativeField & (
  | { kind: "switch"; value: boolean }
  | { kind: "choice"; value: string; choices: { id: string; label: string; detail?: string; group?: string }[] }
);
