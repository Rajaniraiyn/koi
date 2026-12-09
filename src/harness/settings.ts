import { z } from "zod";

export const efforts = [
  { id: "provider-default", label: "Harness default" },
  { id: "none", label: "None" },
  { id: "minimal", label: "Minimal" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Maximum" },
] as const;
export const effortSchema = z.enum(efforts.map(({ id }) => id));
export type Effort = (typeof efforts)[number]["id"];

export const defaultEfforts = efforts.filter(({ id }) => id === "provider-default" || id === "low" || id === "medium" || id === "high");

export function effortLevels(values: readonly string[]): Effort[] {
  return efforts.flatMap(({ id }) => id !== "provider-default" && values.includes(id) ? [id] : []);
}

export function compatibleEffort(value: Effort | undefined, levels: readonly Effort[] | undefined): Effort | undefined {
  return value && value !== "provider-default" && levels && !levels.includes(value) ? "provider-default" : value;
}

type Field = { id: string; label: string; detail?: string; refreshCatalog?: boolean };
export const apiBaseURLSchema = z.string().trim().url().pipe(z.string().refine((value) => {
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !url.search && !url.hash;
}, "Enter an HTTP or HTTPS API base URL without credentials, a query, or a fragment."));

export const apiBaseURLOption = {
  id: "apiBaseURL", label: "API base URL", kind: "text", schema: apiBaseURLSchema, refreshCatalog: true,
  detail: "Changes the endpoint this harness sends prompts and authentication to. Leave blank to use its configured endpoint.",
} as const;

/** The switch of a harness whose runtime does not wake its agent itself (`Harness.wakeOption`). */
export const wakeOption = {
  id: "wakeOnBackground", label: "Wake the agent when a background agent finishes", kind: "switch", default: false,
  detail: "Codex does not continue on its own when an agent it started finishes. This starts a turn without you asking, which spends tokens or plan usage, when the session is idle.",
} as const;

/**
 * Every harness has this option (`defineHarness` adds it): how long a session may sit idle before the host closes its
 * agent's process, which the next prompt starts again from the agent's own continuation. Blank is `idleReleaseDefault`, 0 never.
 */
export const idleReleaseOption = {
  id: "idleReleaseMinutes", label: "Free the agent's process when idle (minutes)", kind: "number", min: 0, max: 24 * 60,
  detail: "A session with no turn, question, background agent or queued prompt for this long has its agent process closed, to free its memory. Your next message starts it again and continues the same conversation. Blank is 5 minutes; 0 keeps it running until you close the session.",
} as const;
export const idleReleaseDefault = 5;

/** Ms a session may be idle before its agent's process is closed (`idleReleaseOption`); none: never. */
export function idleReleaseMs(options?: HarnessOptions): number | undefined {
  const minutes = options?.[idleReleaseOption.id];
  const grace = typeof minutes === "number" ? minutes : idleReleaseDefault;
  return grace > 0 ? grace * 60_000 : undefined;
}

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

export type NativeChoice = Extract<NativeOption, { kind: "choice" }>;

/** These ACP categories can change when the selected model changes. */
export function isModelNativeOption(option: NativeOption): boolean {
  return option.category === "model_config" || option.category === "thought_level" || option.category === "speed";
}

export function withNativeValue(option: NativeOption, value: OptionValue | undefined): NativeOption {
  if (option.kind === "switch" && typeof value === "boolean") return { ...option, value };
  if (option.kind === "choice" && typeof value === "string" && option.choices.some((choice) => choice.id === value)) return { ...option, value };
  return option;
}
