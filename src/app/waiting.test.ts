// The count behind the badge and the tray reads each session once, with a set's lookup for its unread mark.
import { expect, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { createHost, type SessionInfo } from "../host";
import { waitingCount } from "./presence";

test("waiting sessions are counted across machines, however many are listed", async () => {
  const base = createHost("desk", "desk", echoHarnesses);
  await base.ready;
  const one = await base.createSession("/work");
  const model = base.sessions().find((session) => session.id === one);
  if (!model) throw new Error("the session was not listed");
  const many = (count: number, every: number): SessionInfo[] => Array.from({ length: count }, (_, index) => ({ ...model, id: `s-${index}`, waiting: index % every === 0 }));
  const host = (sessions: SessionInfo[]) => ({ ...base, sessions: () => sessions });
  expect(waitingCount([])).toBe(0);
  expect(waitingCount([host(many(200, 40))])).toBe(5);
  // 5,000 listed, one in 250 waiting: still one pass, and the machines add up.
  expect(waitingCount([host(many(5000, 250)), host(many(10, 5))])).toBe(20 + 2);
});
