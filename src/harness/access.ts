// How much an agent may do without asking, as one ladder across harnesses. Each harness marks its own permission modes
// with a rung (`PermissionMode.access`); delegation compares and caps modes by rung, never by their native names.
import { z } from "zod";
import type { Harness, PermissionMode } from "./define";
import type { NativeChoice, NativeOption } from "./settings";

export const accessLevels = ["read-only", "approval-required", "auto-accept-edits", "full"] as const;
export const accessSchema = z.enum(accessLevels);
export type Access = z.infer<typeof accessSchema>;

export const accessLabels: Record<Access, string> = {
  "read-only": "Read only",
  "approval-required": "Ask before changes",
  "auto-accept-edits": "Accept edits",
  full: "Full access",
};

const rank = (access: Access) => accessLevels.indexOf(access);

/** The narrower of two rungs. */
export const narrower = (a: Access, b: Access): Access => (rank(a) <= rank(b) ? a : b);

/** A mode's rung; a mode that does not say is treated as asking before changes, the safe middle. */
export const accessOf = (mode: Pick<PermissionMode, "access">): Access => mode.access ?? "approval-required";

/** The rung of the mode named `id` of `modes`; a mode the harness does not list is the narrowest. */
export const accessOfMode = (modes: readonly PermissionMode[], id: string): Access => {
  const mode = modes.find((known) => known.id === id);
  return mode ? accessOf(mode) : "read-only";
};

/** The widest mode of `modes` that stays within `access` (the first declared among equals); none when every mode is wider. */
export function modeWithin(modes: readonly PermissionMode[], access: Access): PermissionMode | undefined {
  let best: PermissionMode | undefined;
  for (const mode of modes) if (rank(accessOf(mode)) <= rank(access) && (!best || rank(accessOf(mode)) > rank(accessOf(best)))) best = mode;
  return best;
}

/**
 * The rung of each mode name an ACP agent may advertise, by the mode's id or name with case and punctuation ignored. The one
 * table for every ACP agent; a name it lacks is `approval-required` and said to be unmapped (never a wider rung). Koi still
 * answers every permission request the agent sends, so `build`, `code` or `agent` are not `full`.
 * TODO: honour an agent-declared hint if ACP ever standardises one (a mode's `_meta` carries none in any agent Koi knows).
 */
const acpModeRungs: Record<Access, readonly string[]> = {
  "read-only": ["plan", "readonly", "askonly"],
  "approval-required": ["default", "ask", "build", "code", "agent", "normal"],
  "auto-accept-edits": ["acceptedits", "autoedit"],
  full: ["yolo", "bypass", "full", "auto", "dontask", "dangerous"],
};

const plainName = (text: string) => text.toLowerCase().replace(/[^a-z]+/g, "");

/** The rung of an ACP agent's session mode, and whether the table knows it. */
export function accessOfAcpMode({ id, name }: { id: string; name?: string }): { access: Access; mapped: boolean } {
  const names = [plainName(id), ...(name ? [plainName(name)] : [])];
  const found = accessLevels.find((level) => acpModeRungs[level].some((known) => names.includes(known)));
  return found ? { access: found, mapped: true } : { access: "approval-required", mapped: false };
}

/** The native option that is an ACP agent's session mode. */
export const modeChoiceIn = (options: readonly NativeOption[] | undefined): NativeChoice | undefined =>
  options?.find((option): option is NativeChoice => option.kind === "choice" && option.category === "mode");

/** An ACP agent's advertised session modes as permission modes, each with its rung; the mode the agent is in is the default. */
export const permissionModesOfChoice = (choice: NativeChoice): PermissionMode[] =>
  choice.choices.map(({ id, label, detail }) => {
    const { access, mapped } = accessOfAcpMode({ id, name: label });
    return { id, label, description: detail ?? "", access, isDefault: id === choice.value, dangerous: access === "full", unmapped: !mapped || undefined };
  });

/**
 * The permission modes `harness` offers a session whose native options are `options`: for a harness whose modes are the
 * agent's own (`nativeModes`, ACP), the agent's advertised modes; otherwise, or while the agent advertises none, its fixed list.
 */
export function permissionModesIn(harness: Pick<Harness, "permissionModes" | "nativeModes">, options: readonly NativeOption[] | undefined): readonly PermissionMode[] {
  const choice = harness.nativeModes ? modeChoiceIn(options) : undefined;
  return choice ? permissionModesOfChoice(choice) : harness.permissionModes;
}
