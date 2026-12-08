import { expect, test } from "nsh/test";
import { accessOfAcpMode, permissionModesIn, permissionModesOfChoice } from "./access";
import type { NativeOption } from "./settings";

test("an ACP agent's mode names read as rungs by id or name, case and punctuation ignored", () => {
  const rung = (id: string, name?: string) => accessOfAcpMode({ id, name }).access;
  for (const id of ["plan", "Plan", "read-only", "readonly", "ask-only"]) expect(rung(id)).toBe("read-only");
  // `build` is not full: Koi still asks for every permission request the agent sends.
  for (const id of ["default", "ask", "build", "code", "agent", "normal"]) expect(rung(id)).toBe("approval-required");
  for (const id of ["accept-edits", "auto-edit", "acceptEdits"]) expect(rung(id)).toBe("auto-accept-edits");
  for (const id of ["yolo", "bypass", "full", "auto", "dontAsk", "dangerous"]) expect(rung(id)).toBe("full");
  expect(rung("mode-7", "Plan")).toBe("read-only");
  expect(accessOfAcpMode({ id: "build" }).mapped).toBe(true);
});

test("an unknown mode is approval-required and marked unmapped, never wider", () => {
  expect(accessOfAcpMode({ id: "turbo", name: "Turbo" })).toEqual({ access: "approval-required", mapped: false });
});

const choice = (value: string): NativeOption => ({
  id: "mode", label: "Session Mode", category: "mode", kind: "choice", value,
  choices: [{ id: "build", label: "Build", detail: "Executes tools." }, { id: "plan", label: "Plan" }, { id: "turbo", label: "Turbo" }],
});

test("the agent's advertised modes are its permission modes, the one it is in is the default, and with none the harness's list stands", () => {
  const modes = permissionModesOfChoice(choice("plan") as Extract<NativeOption, { kind: "choice" }>);
  expect(modes.map(({ id, access, isDefault, unmapped }) => [id, access, isDefault, unmapped])).toEqual([
    ["build", "approval-required", false, undefined], ["plan", "read-only", true, undefined], ["turbo", "approval-required", false, true],
  ]);
  const ask = [{ id: "default", label: "Ask", description: "", access: "approval-required" as const }];
  expect(permissionModesIn({ permissionModes: ask, nativeModes: true }, [choice("build")]).map(({ id }) => id)).toEqual(["build", "plan", "turbo"]);
  expect(permissionModesIn({ permissionModes: ask, nativeModes: true }, [])).toBe(ask);
  expect(permissionModesIn({ permissionModes: ask, nativeModes: true }, undefined)).toBe(ask);
  // A harness with fixed modes ignores a mode option.
  expect(permissionModesIn({ permissionModes: ask }, [choice("build")])).toBe(ask);
});
