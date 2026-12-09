import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { messageOf } from "../lib/errors";
import { type Admit, serve } from ".";
import { linesChannel } from "./lines";
import { type KoiMachine, SignInRequired } from "./machine";
import { koiTransport } from "./transports";
import { echoHarnesses, lineStream, until } from "./testing";
import { loopback } from "./loopback";

/** One Koi, on the network at "desk:1" while `up` (a code, then a token), and over SSH at "box" (its rendezvous secret, new each launch). */
function koi() {
  const host = createHost("this", "desk", echoHarnesses);
  const streams: ReturnType<typeof lineStream>[] = [];
  const opened: string[] = [];
  const state = { up: true, secret: "launch-1", streams, opened };
  const admit: Admit = (secret, local) => (local && secret === state.secret ? secret : secret === "424242" || secret === "token" ? "token" : undefined);
  const transport = koiTransport({
    async lan(address) {
      state.opened.push(`lan ${address}`);
      const [here, there] = loopback();
      // Another install on the usual port, which knows no token.
      if (address === "stranger:1") {
        serve(createHost("other", "other", echoHarnesses), here, () => undefined, { id: "other-id" });
        return there;
      }
      if (!state.up || address !== "desk:1") throw new Error(`Could not reach ${address}`);
      serve(host, here, admit, { id: "desk-id" });
      return there;
    },
    async ssh(target) {
      state.opened.push(`ssh ${target}`);
      if (target === "locked") throw new SignInRequired(target);
      const stream = lineStream(host, admit, "desk-id");
      state.streams.push(stream);
      return { channel: linesChannel(stream.stream), secret: state.secret };
    },
    async here() {
      state.opened.push("here");
      const stream = lineStream(host, admit, "desk-id");
      state.streams.push(stream);
      return { channel: linesChannel(stream.stream), secret: state.secret };
    },
  });
  return { host, state, transport };
}

test("a Koi over the network pairs with a code, gives its token, and reconnects with it", async () => {
  const { state, transport } = koi();
  const machine: KoiMachine = { id: "lan:desk:1", kind: "koi", name: "desk:1", routes: [{ via: "lan", address: "desk:1" }] };
  const reached = await transport.reach(machine, { secret: "424242" });
  expect([reached.host.id, reached.host.name, reached.token]).toEqual(["desk-id", "desk", "token"]);
  let lost = false;
  reached.onClose(() => (lost = true));
  state.up = false;
  reached.close();
  state.up = true;
  await reached.reconnect();
  expect(lost).toBe(false); // closed for good, not lost
  expect(reached.host.connection?.()).toBe("connected");
  expect(await reached.host.folders("/")).toBeTruthy();
  reached.close();
});

test("a Koi's routes are tried in order; over SSH it is reached with its rendezvous secret, a new one after it relaunched", async () => {
  const { state, transport } = koi();
  const machine: KoiMachine = { id: "desk-id", kind: "koi", name: "desk", routes: [{ via: "lan", address: "gone:1" }, { via: "ssh", target: "box" }] };
  const reached = await transport.reach(machine);
  expect(state.opened).toEqual(["lan gone:1", "ssh box"]);
  expect(reached.token).toBeUndefined(); // the rendezvous secret is no token to keep
  expect(state.streams[0]?.greeting()).toBe("KOI/1");

  // The far Koi relaunched: the old stream ends, and its rendezvous has a new secret.
  state.secret = "launch-2";
  state.streams[0]?.exit();
  await until(() => reached.host.connection?.() === "reconnecting");
  await reached.reconnect();
  expect(reached.host.connection?.()).toBe("connected");
  expect(reached.host.id).toBe("desk-id");
  reached.close();
});

test("another Koi on this machine is reached on its loopback with the secret it left, no token kept", async () => {
  const { state, transport } = koi();
  const machine: KoiMachine = { id: "here", kind: "koi", name: "This machine", routes: [{ via: "here" }] };
  const reached = await transport.reach(machine);
  expect([state.opened, reached.host.id, reached.token]).toEqual([["here"], "desk-id", undefined]);
  expect(state.streams[0]?.greeting()).toBe("KOI/1");
  reached.close();
});

test("when no route opens, the one that asks the user to sign in says so", async () => {
  const { transport } = koi();
  const machine: KoiMachine = { id: "desk-id", kind: "koi", name: "desk", routes: [{ via: "lan", address: "gone:1" }, { via: "ssh", target: "locked" }] };
  const failure = await transport.reach(machine).then(() => undefined, (error: unknown) => error);
  expect(failure instanceof SignInRequired).toBe(true);
  const only: KoiMachine = { ...machine, routes: [{ via: "lan", address: "gone:1" }] };
  expect(await transport.reach(only).then(() => "", messageOf)).toBe("Could not reach gone:1");
});

test("a route where another Koi answers is passed over: its refusal is not the machine's, and the next route reaches it", async () => {
  const { state, transport } = koi();
  const machine: KoiMachine = { id: "desk-id", kind: "koi", name: "desk", routes: [{ via: "lan", address: "stranger:1" }, { via: "lan", address: "desk:1" }], token: "token" };
  const reached = await transport.reach(machine);
  expect([state.opened, reached.host.id]).toEqual([["lan stranger:1", "lan desk:1"], "desk-id"]);
  reached.close();
  const only: KoiMachine = { ...machine, routes: [{ via: "lan", address: "stranger:1" }] };
  expect(await transport.reach(only).then(() => "", messageOf)).toBe("Another Koi answered in its place");
  // Kept under its route (never named by a hello), any Koi there is the machine, and its refusal stands.
  expect(await transport.reach({ ...only, id: "lan:stranger:1" }).then(() => "", messageOf)).toBe("Wrong or expired pairing code");
});
