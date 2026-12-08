// The mappings between T3 Code's words and Koi's (`t3.ts`): every row of each table, both ways, and the one-way losses.
import { expect, test } from "nsh/test";
import { accessLevels } from "../../harness/access";
import { agentIds } from "../agents";
import { driverKinds, requestKinds, runtimeModes } from "./contract";
import { accessOfRuntimeMode, agentOfDriver, driverKindOf, isDriverKind, requestKindOf, runtimeModeOf, runtimeModesOf } from "./t3";

test("each T3 runtimeMode is a Koi rung, `inherit` is none, and the rungs read back in T3's words", () => {
  expect(runtimeModes.map(accessOfRuntimeMode)).toEqual(["approval-required", "auto-accept-edits", "full"]);
  expect(accessOfRuntimeMode("inherit")).toBeUndefined();
  expect(accessLevels.map(runtimeModeOf)).toEqual(["approval-required", "approval-required", "auto-accept-edits", "full-access"]);
  // The round trip holds for every T3 value; the one rung without a T3 name (`read-only`) reads as the narrowest.
  for (const mode of runtimeModes) {
    const access = accessOfRuntimeMode(mode);
    expect(access && runtimeModeOf(access)).toBe(mode);
  }
});

test("a harness's rungs list as T3 runtime modes: each once, in T3's order, with read-only omitted", () => {
  expect(runtimeModesOf(["read-only", "approval-required", "auto-accept-edits", "full"])).toEqual(["approval-required", "auto-accept-edits", "full-access"]);
  expect(runtimeModesOf(["read-only"])).toEqual([]);
  expect(runtimeModesOf(["full", "approval-required"])).toEqual(["approval-required", "full-access"]);
});

test("every Koi harness has one T3 driver kind and back, and a name Koi does not know is no driver", () => {
  expect(agentIds.map(driverKindOf)).toEqual(["claudeAgent", "codex", "opencode"]);
  expect([...driverKinds].map(agentOfDriver)).toEqual(["claude-code", "codex", "opencode"]);
  expect(agentOfDriver("cursor")).toBeUndefined();
  expect(driverKindOf("future-agent")).toBe("future-agent");
  expect(isDriverKind("claudeAgent")).toBe(true);
  expect(isDriverKind("claude-code")).toBe(false);
});

test("a pending approval's tool names its T3 request kind", () => {
  expect(["Bash", "command", "mcp__koi__shell"].map(requestKindOf)).toEqual(["command", "command", "command"]);
  expect(["Read", "Grep", "WebFetch"].map(requestKindOf)).toEqual(["file-read", "file-read", "file-read"]);
  expect(["Edit", "Write", "apply_patch", "edit"].map(requestKindOf)).toEqual(["file-change", "file-change", "file-change", "file-change"]);
  expect(["mcp__koi__delegate_task", "task", ""].map(requestKindOf)).toEqual(["permission", "permission", "permission"]);
  for (const tool of ["Bash", "Read", "Edit", "other"]) expect(requestKinds).toContain(requestKindOf(tool));
});
