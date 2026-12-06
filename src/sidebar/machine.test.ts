import { expect, test } from "nsh/test";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import type { Pty } from "../native/pty";
import { pairMachineAgain, reconnectMachine, signIn } from "../sync/machines";
import { actionFor, connected } from "./machine";

const host = createHost("machine-test", "machine-test", echoHarnesses);
/** A host whose connection is down, as a mirror lost from its machine is. */
const lost = Object.assign(createHost("lost", "lost", echoHarnesses), { connected: () => false });
const terminal: Pty = { write() {}, resize() {}, kill() {}, onData: () => () => {}, onExit: () => () => {} };

test("a machine's state is one status line and the action that helps, from one table", () => {
  const cases = [
    { state: { host }, text: "Connected", action: undefined },
    { state: {}, text: "Connecting…", action: undefined },
    { state: { retrying: true }, text: "Connecting…", action: undefined },
    { state: { error: "refused" }, text: "Offline · Reconnect", action: reconnectMachine },
    { state: { error: "refused", retrying: true }, text: "Reconnecting…", action: undefined },
    { state: { host: lost }, text: "Offline · Reconnect", action: reconnectMachine },
    { state: { host: lost, retrying: true }, text: "Reconnecting…", action: undefined },
    { state: { unpaired: true }, text: "Not paired · Pair again", action: pairMachineAgain },
    { state: { signIn: {} }, text: "Sign in", action: signIn },
    { state: { signIn: { terminal } }, text: "Sign in", action: signIn },
  ];
  for (const { state, text, action } of cases) {
    const status = actionFor(state);
    expect([JSON.stringify(Object.keys(state)), status.text, status.action?.run]).toEqual([JSON.stringify(Object.keys(state)), text, action]);
  }
});

test("asking to sign in and a refused token outrank what the connection says; reaching it is busy, not actionable", () => {
  expect(actionFor({ host, signIn: {} }).status).toBe("Needs sign-in");
  expect(actionFor({ host, unpaired: true }).status).toBe("Not paired");
  expect(actionFor({ error: "x", unpaired: true }).tone).toBe("warn");
  expect(actionFor({}).busy).toBe(true);
  expect(actionFor({ retrying: true, error: "x" }).busy).toBe(true);
  expect(actionFor({ error: "x" }).busy).toBeUndefined();
  expect([actionFor({ host }).tone, actionFor({ error: "x" }).tone]).toEqual(["up", "destructive"]);
});

test("a machine is connected once its host is reached and its connection is up", () => {
  expect([connected({}), connected({ host }), connected({ host: lost })]).toEqual([false, true, false]);
});
