import { expect, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { createHost, type SessionInfo } from "../host";
import { fullTime } from "../ui/time";
import { hintOf } from "./hint";

async function session(extra: Partial<SessionInfo>): Promise<SessionInfo> {
  const host = createHost("desk", "desk", echoHarnesses);
  await host.ready;
  const id = await host.createSession("/work");
  const made = host.sessions().find((each) => each.id === id);
  if (!made) throw new Error("the session was not listed");
  return { ...made, title: "Parser", updated: Date.UTC(2026, 11, 10, 9, 30), ...extra };
}

const digest = { messages: 6, prompts: 3, lastPrompt: "Rename the module", lastReply: "Renamed it and its callers.", lastActivity: 1, pending: 0 };

test("a row's hint names the session, its state, its last reply and when it moved", async () => {
  const hint = hintOf(await session({ digest, waiting: true }), "approval");
  expect(hint?.label).toBe("Parser");
  expect(hint?.detail).toBe(`Needs approval\nRenamed it and its callers.\n${fullTime(Date.UTC(2026, 11, 10, 9, 30))}`);
});

test("without a reply it says the last prompt, and without a digest only when", async () => {
  expect(hintOf(await session({ digest: { ...digest, lastReply: "" } }), "idle")?.detail.split("\n")[0]).toBe("Rename the module");
  expect(hintOf(await session({}), "idle")?.detail).toBe(fullTime(Date.UTC(2026, 11, 10, 9, 30)));
  expect(hintOf(undefined, "idle")).toBeUndefined();
});
