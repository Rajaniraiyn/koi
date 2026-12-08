import { expect, test } from "nsh/test";
import { answer, caller, methods } from "./rpc";
import { until } from "./testing";
import { loopback } from "./loopback";

type Calls = { add(a: number, b?: number): Promise<number>; fail(): Promise<void>; secret(): Promise<string> };
const names = { add: true, fail: true, secret: true } satisfies Record<keyof Calls, true>;
type Told = { event: "told"; text: string };

function pair(guard?: (name: string) => void) {
  const [here, there] = loopback();
  const seen: unknown[][] = [];
  const failed: string[] = [];
  // The host's own object holds more than its calls (`hidden`): only the named ones are on the wire.
  const handlers = {
    add: async (a: number, b?: number) => (seen.push(b === undefined ? [a] : [a, b]), a + (b ?? 1)),
    fail: () => Promise.reject(new Error("no")),
    secret: async () => "shown",
    hidden: async () => "hidden",
  };
  const tell = answer<Calls, Told>(here, handlers, names, { guard, failed: (name) => failed.push(name) });
  const told: Told[] = [];
  const far = caller<Calls, Told>(there, names, (event) => told.push(event), () => "Lost it");
  return { tell, far, told, seen, failed, there };
}

test("calls are answered with a result or an error, and events reach the caller", async () => {
  const { tell, far, told, failed } = pair();
  expect(await far.remote.add(1, 2)).toBe(3);
  expect(await far.remote.fail().then(() => "", (error: Error) => error.message)).toBe("no");
  expect(failed).toEqual(["fail"]);
  tell({ event: "told", text: "hi" });
  await until(() => told.length === 1);
  expect(told[0]).toEqual({ event: "told", text: "hi" });
});

test("an optional argument left out stays out, and a call the host does not name is refused", async () => {
  const { far, seen } = pair();
  expect(await far.remote.add(1, undefined)).toBe(2);
  expect(seen).toEqual([[1]]);
  expect(await far.call("hidden", []).then(() => "", (error: Error) => error.message)).toBe("Unknown call hidden");
});

test("a guard refuses calls, and a call sent when the channel closes fails rather than hang", async () => {
  const refuse = pair((name) => {
    throw new Error(`not ${name}`);
  });
  expect(await refuse.far.remote.add(1).then(() => "", (error: Error) => error.message)).toBe("not add");
  const lost = pair();
  const losing = lost.far.remote.add(1);
  lost.there.close();
  expect(await losing.then(() => "", (error: Error) => error.message)).toBe("Lost it");
});

test("an asynchronous write rejection settles its own call without closing the channel", async () => {
  const [here, there] = loopback();
  answer(here, { add: async (value: number) => value + 1 }, { add: true });
  const error = new RangeError("The socket message is too large");
  let first = true;
  const far = caller<Calls, Told>({
    ...there,
    send(text) {
      if (!first) return there.send(text);
      first = false;
      return Promise.reject(error);
    },
  }, names, () => {}, () => "Lost it");
  const rejected = far.remote.add(1).catch((error: unknown) => error);
  expect(await far.remote.add(2)).toBe(3);
  expect(await rejected).toBe(error);
});

test("a rejected event write leaves the channel open, and a rejected reply releases the caller", async () => {
  const [here, there] = loopback();
  let accept = false;
  const tell = answer<{ add(a: number): Promise<number> }, Told>({
    ...here,
    send: (text) => accept ? here.send(text) : Promise.reject(new Error("Could not write")),
  }, { add: async (value) => value + 1 }, { add: true });
  const far = caller<Calls, Told>(there, names, () => {}, () => "Lost it");
  tell({ event: "told", text: "not delivered" });
  accept = true;
  expect(await far.remote.add(1)).toBe(2);
  accept = false;
  expect(await far.remote.add(2).catch((error: Error) => error.message)).toBe("Lost it");
});

test("the failure hook closes an asynchronous channel after writing the error reply", async () => {
  const [here, there] = loopback();
  answer({
    ...here,
    send: (text) => Promise.resolve().then(() => here.send(text)),
  }, { secret: async () => "hidden" }, { secret: true }, {
    guard: () => { throw new Error("Not paired"); },
    failed: here.close,
  });
  const far = caller<Calls, Told>(there, names, () => {}, () => "Lost it");
  expect(await far.remote.secret().catch((error: Error) => error.message)).toBe("Not paired");
});

test("methods turn a table of names into calls", async () => {
  const sent: [string, unknown[]][] = [];
  const calls = methods<Calls>(names, async (name, args) => (sent.push([name, args]), 7));
  expect(await calls.add(1, 2)).toBe(7);
  expect(sent).toEqual([["add", [1, 2]]]);
});
