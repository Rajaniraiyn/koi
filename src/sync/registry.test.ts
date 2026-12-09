import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { createHost, type Host } from "../host";
import { messageOf } from "../lib/errors";
import type { Pty } from "../native/pty";
import { type Admit, type Channel, OfflineError, serve } from ".";
import { type Machine, type MachineStore, type Reached, SignInRequired, type SshMachine, sshId, type Transport } from "./machine";
import { createRegistry, machineStore, routeName, webMachineStore } from "./registry";
import { koiTransport } from "./transports";
import { echoHarnesses, memoryMachines, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);

/** Kois on a pretend network: each address serves its host while `up`; `set(address, false)` cuts every connection to it. */
function network() {
  const machines = new Map<string, { host: ReturnType<typeof createHost>; admit: Admit; up: boolean; open: Channel[] }>();
  const opened: string[] = [];
  return {
    /** A Koi named `name` (its id too) at `addresses`: several addresses are one Koi reached several ways. */
    add(name: string, ...addresses: string[]) {
      const host = createHost(name, name, echoHarnesses);
      for (const address of addresses) machines.set(address, { host, admit, up: true, open: [] });
      return host;
    },
    /** A Koi named `name` at `address` that paired with nothing here: it refuses every token (a test run on the usual port). */
    stranger(name: string, address: string) {
      machines.set(address, { host: createHost(name, name, echoHarnesses), admit: () => undefined, up: true, open: [] });
    },
    set(address: string, up: boolean) {
      const machine = machines.get(address);
      if (!machine) return;
      machine.up = up;
      if (!up) machine.open.splice(0).forEach((channel) => channel.close());
    },
    /** Every address a channel was asked for. */
    opened,
    async open(address: string): Promise<Channel> {
      opened.push(address);
      const machine = machines.get(address);
      if (!machine?.up) throw new Error(`Could not reach ${address}`);
      const [here, there] = loopback();
      serve(machine.host, here, machine.admit);
      machine.open.push(here);
      return there;
    },
  };
}

/** A terminal ssh would ask in: what the user typed. */
function terminal(): Pty & { typed: string[] } {
  const typed: string[] = [];
  return { typed, write: (data) => void typed.push(data), resize() {}, kill() {}, onData: () => () => {}, onExit: () => () => {} };
}

/**
 * SSH machines that ask the user to sign in once (a passphrase): without a sign-in a reach fails with
 * `SignInRequired`; with one, ssh asks in `asking` until `answer()`. `drop()` cuts the connection a reach made.
 */
function sshMachines() {
  const asking = terminal();
  let answer = () => {};
  const state = { signedIn: false, reaches: 0, reconnects: 0, closed: 0, drop: () => {} };
  const transport: Transport<SshMachine> = {
    available: true,
    async reach(machine, options = {}) {
      state.reaches++;
      const signIn = async (ask?: (terminal?: Pty) => void) => {
        if (state.signedIn) return;
        if (!ask) throw new SignInRequired(machine.target);
        ask(asking);
        await new Promise<void>((resolve) => (answer = resolve));
        state.signedIn = true;
        ask(undefined);
      };
      await signIn(options.signIn);
      const host: Host = createHost(machine.id, machine.name, echoHarnesses);
      const listeners = new Set<() => void>();
      state.drop = () => listeners.forEach((listener) => listener());
      const reached: Reached = {
        host,
        onClose: (listener) => void listeners.add(listener),
        async reconnect(again = {}) {
          state.reconnects++;
          await signIn(again.signIn);
        },
        setRetrying() {},
        close: () => void state.closed++,
      };
      return reached;
    },
  };
  return { transport, state, asking, answer: () => answer() };
}

const desk = (token = "token", address = "a:1"): Machine => ({ id: "desk", kind: "koi", name: "desk", routes: [{ via: "lan", address }], token });

function registry(net: ReturnType<typeof network>, store: MachineStore = memoryMachines().store, options: { delay?: () => number; attempts?: number; ssh?: Transport<SshMachine> } = {}) {
  const ssh = options.ssh ?? sshMachines().transport;
  return createRegistry({ store, transports: { koi: koiTransport({ lan: net.open, ssh: () => Promise.reject(new Error("No SSH here")), here: () => Promise.reject(new Error("No other Koi here")) }), ssh }, ...options });
}

/** A Koi known by its LAN address until its hello names it. */
const lanKoi = (address: string, token: string): Machine => ({ id: `lan:${address}`, kind: "koi", name: address, routes: [{ via: "lan", address }], token });

test("a pairing made before the kept machines load (a link that launched the app) keeps them", async () => {
  const net = network();
  net.add("old", "a:1");
  net.add("new", "b:1");
  const { store, saved, load } = memoryMachines([{ id: "old", kind: "koi", name: "old", routes: [{ via: "lan", address: "a:1" }], token: "token" }], true);
  const machines = registry(net, store);
  const pairing = machines.pair({ via: "lan", address: "b:1" }, "424242");
  await until(() => Boolean(machines.states()["new"]?.host));
  load();
  const host = await pairing;
  expect(host.name).toBe("new");
  expect(saved.at(-1)?.map((each) => each.id).sort()).toEqual(["new", "old"]);
  await until(() => machines.states()["old"]?.host?.connection?.() === "connected");
  expect(machines.machines().find((each) => each.id === "new")).toEqual({ id: "new", kind: "koi", name: "new", routes: [{ via: "lan", address: "b:1" }], token: "token" });
});

test("while a lost machine is retried a send waits for it; once the tries run out it fails at once", async () => {
  const net = network();
  net.add("desk", "a:1");
  const machines = registry(net, undefined, { delay: () => 20, attempts: 2 });
  const host = await machines.pair({ via: "lan", address: "a:1" }, "424242");
  const id = await host.createSession("/work");

  net.set("a:1", false);
  await until(() => host.connection?.() === "reconnecting");
  // Sent while it reconnects: it waits, then goes once the machine is back.
  let sent = false;
  const sending = host.send(id, "hi").then(() => (sent = true));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(sent).toBe(false);
  net.set("a:1", true);
  await sending;
  expect(host.connection?.()).toBe("connected");
  await until(() => host.chat(id).messages.length === 2);

  // Down for good: after its tries it is offline, and a send fails at once.
  net.set("a:1", false);
  await until(() => host.connection?.() === "offline");
  expect(machines.states()["desk"]?.retrying).toBe(false);
  const failure = await host.send(id, "again").then(() => undefined, (error: unknown) => error);
  expect(failure instanceof OfflineError).toBe(true);
  expect(messageOf(failure)).toBe("desk is offline");

  // A send that waited when the tries ran out fails too, rather than hang.
  net.set("a:1", true);
  expect(await machines.retryNow("desk")).toBe(host); // the same host carries on
  expect(host.connection?.()).toBe("connected");
  net.set("a:1", false);
  await until(() => host.connection?.() === "reconnecting");
  const waited = host.send(id, "later").then(() => "sent", messageOf);
  expect(await waited).toBe("desk is offline");
});

test("a call made while the channel is closed never hangs: Reconnect (the host's retry) brings it back", async () => {
  const net = network();
  net.add("desk", "a:1");
  const machines = registry(net, undefined, { delay: () => 5, attempts: 1 });
  const host = await machines.pair({ via: "lan", address: "a:1" }, "424242");
  net.set("a:1", false);
  await until(() => host.connection?.() === "offline");
  net.set("a:1", true);
  host.retry?.();
  await until(() => host.connection?.() === "connected");
  expect(await host.folders("/")).toBeTruthy();
});

test("with the network gone, a machine waiting for its next try is offline at once; back, every machine is tried", async () => {
  const net = network();
  net.add("desk", "a:1");
  const machines = registry(net, undefined, { delay: () => 60_000 });
  const host = await machines.pair({ via: "lan", address: "a:1" }, "424242");
  net.set("a:1", false);
  await until(() => machines.states()["desk"]?.retrying === true);
  machines.goneOffline();
  expect(machines.states()["desk"]?.retrying).toBe(false);
  expect(host.connection?.()).toBe("offline");
  net.set("a:1", true);
  machines.retryAll();
  await until(() => host.connection?.() === "connected");
});

test("a machine that forgot this device refuses its token: it stays listed as unpaired, is not retried, and pairs again with a code", async () => {
  const net = network();
  net.add("desk", "a:1");
  const { store, saved } = memoryMachines([desk("stale")]);
  const machines = registry(net, store, { delay: () => 5 });
  await until(() => machines.states()["desk"]?.unpaired === true);
  expect(machines.states()["desk"]).toMatchObject({ error: "Wrong or expired pairing code", retrying: false });
  expect(machines.machines()).toEqual([desk("stale")]);
  await expect(machines.retryNow("desk")).rejects.toThrow("Wrong or expired pairing code");
  machines.retryAll();
  expect(machines.states()["desk"]).toMatchObject({ unpaired: true, retrying: false });
  expect(machines.states()["desk"]?.host).toBeUndefined();
  // Paired again with the code, it is a machine like any other.
  const host = await machines.pair({ via: "lan", address: "a:1" }, "424242");
  expect(host.connection?.()).toBe("connected");
  expect(machines.states()["desk"]?.unpaired).toBe(false);
  expect(saved.at(-1)).toEqual([desk("token")]);
});

test("another Koi refusing at a machine's address does not unpair it: it is retried, and reached once back there", async () => {
  const net = network();
  net.stranger("test-run", "a:1"); // took the port the machine paired on
  const { store } = memoryMachines([desk()]);
  const machines = registry(net, store, { delay: () => 5, attempts: 1000 });
  await until(() => net.opened.length >= 3);
  expect(machines.states()["desk"]).toMatchObject({ error: "Another Koi answered in its place", retrying: true });
  expect(machines.states()["desk"]?.unpaired).toBeFalsy();
  net.add("desk", "a:1");
  await until(() => machines.states()["desk"]?.host?.connection?.() === "connected");
  expect(machines.states()["desk"]).toMatchObject({ unpaired: false, error: undefined });
  expect(machines.machines()).toEqual([desk()]);
});

test("a Koi kept under its address learns its id from its first hello; from then on another Koi there cannot unpair it", async () => {
  const net = network();
  net.add("desk", "a:1");
  const { store } = memoryMachines([lanKoi("a:1", "token")]);
  const machines = registry(net, store, { delay: () => 5, attempts: 1000 });
  await until(() => machines.states()["desk"]?.host?.connection?.() === "connected");
  expect(machines.machines()).toEqual([desk()]);

  // The machine quits and a stranger takes its port: the connection is lost, retried, and refused by the stranger alone.
  net.set("a:1", false);
  net.stranger("test-run", "a:1");
  await until(() => machines.states()["desk"]?.error === "Another Koi answered in its place");
  expect(machines.states()["desk"]).toMatchObject({ retrying: true });
  expect(machines.states()["desk"]?.unpaired).toBeFalsy();
  const host = machines.states()["desk"]?.host;
  expect(host?.connection?.()).toBe("reconnecting");

  // Back at its address, the same mirror carries on.
  net.add("desk", "a:1");
  await until(() => host?.connection?.() === "connected");
  expect(machines.states()["desk"]?.unpaired).toBe(false);
});

test("a pairing an older Koi kept takes the id its hello gives, merging with the machine kept under it", async () => {
  const net = network();
  net.add("desk", "a:1", "b:1"); // one Koi, at two addresses
  net.add("laptop", "c:1");
  const kept = [desk("token", "b:1"), lanKoi("a:1", "token"), lanKoi("c:1", "token")];
  const { store } = memoryMachines(kept);
  const machines = registry(net, store);
  await until(() => machines.machines().length === 2 && machines.states()["laptop"]?.host?.connection?.() === "connected");
  await until(() => machines.states()["desk"]?.host?.connection?.() === "connected" && Object.keys(machines.states()).length === 2);
  expect(Object.keys(machines.states()).sort()).toEqual(["desk", "laptop"]);
  const merged = machines.machines().find((machine) => machine.id === "desk");
  expect(merged?.kind === "koi" && merged.routes.map(routeName).sort()).toEqual(["a:1", "b:1"]);
  expect(machines.machines().find((machine) => machine.id === "laptop")).toEqual({ id: "laptop", kind: "koi", name: "laptop", routes: [{ via: "lan", address: "c:1" }], token: "token" });
});

test("an older pairing a Koi refuses is paired again with a code, and kept once, under the Koi's own id", async () => {
  const net = network();
  net.add("desk", "a:1");
  const { store } = memoryMachines([lanKoi("a:1", "stale")]);
  const machines = registry(net, store);
  await until(() => machines.states()["lan:a:1"]?.unpaired === true);
  await machines.pair({ via: "lan", address: "a:1" }, "424242");
  expect(machines.machines()).toEqual([desk("token")]);
  expect(Object.keys(machines.states())).toEqual(["desk"]);
});

test("an SSH machine that wants a sign-in waits for one, shows ssh's terminal while it runs, and is forgotten closed", async () => {
  const ssh = sshMachines();
  const box: Machine = { id: sshId("box"), kind: "ssh", name: "box", target: "box" };
  const { store } = memoryMachines([box]);
  const machines = registry(network(), store, { delay: () => 5, ssh: ssh.transport });
  await until(() => Boolean(machines.states()[box.id]?.signIn));
  expect(machines.states()[box.id]).toMatchObject({ signIn: {}, retrying: false, error: "box asks you to sign in" });
  // Not tried again until the user signs in.
  await new Promise((resolve) => setTimeout(resolve, 30));
  machines.retryAll();
  expect(ssh.state.reaches).toBe(1);

  const signingIn = machines.signIn(box.id);
  await until(() => machines.states()[box.id]?.signIn?.terminal === ssh.asking);
  ssh.asking.write("passphrase\r");
  ssh.answer();
  const host = await signingIn;
  expect(machines.states()[box.id]).toMatchObject({ host, retrying: false });
  expect(machines.states()[box.id]?.signIn).toBeUndefined();
  expect(ssh.asking.typed).toEqual(["passphrase\r"]);

  // Lost, it is taken up again: the same host carries on.
  ssh.state.drop();
  await until(() => ssh.state.reconnects === 1);
  await until(() => machines.states()[box.id]?.retrying === false);
  expect(machines.states()[box.id]?.host).toBe(host);

  await machines.forget(box.id);
  expect(ssh.state.closed).toBe(1);
  expect(machines.machines()).toEqual([]);
  expect(machines.states()[box.id]).toBeUndefined();
});

test("an SSH machine is kept once added, signing in as it must; one that cannot be reached is not kept", async () => {
  const ssh = sshMachines();
  const machines = registry(network(), memoryMachines().store, { ssh: ssh.transport });
  await machines.loaded;
  const box: Machine = { id: sshId("box"), kind: "ssh", name: "box", target: "box" };
  const failure = await machines.add(box, { signIn: false }).then(() => undefined, (error: unknown) => error);
  expect(failure instanceof SignInRequired).toBe(true);
  expect([machines.machines(), machines.states()]).toEqual([[], {}]);

  const adding = machines.add(box);
  await until(() => machines.states()[box.id]?.signIn?.terminal === ssh.asking);
  ssh.answer();
  const host = await adding;
  expect(host.id).toBe(box.id);
  expect(machines.machines()).toEqual([box]);
  expect(machines.states()[box.id]?.signIn).toBeUndefined();
});

test("a Koi forgotten is closed, no longer kept and never tried again", async () => {
  const net = network();
  net.add("desk", "a:1");
  const { store } = memoryMachines([desk()]);
  const machines = registry(net, store, { delay: () => 5 });
  await until(() => machines.states()["desk"]?.host?.connection?.() === "connected");
  const host = machines.states()["desk"]?.host;
  await machines.forget("desk");
  expect(host?.connection?.()).toBe("offline");
  expect(machines.machines()).toEqual([]);
  machines.retryAll();
  await expect(machines.retryNow("desk")).rejects.toThrow("No machine desk is kept");
  expect(machines.states()).toEqual({});
});

/** Waits for Storage's `key` to hold what `check` wants (writes are not awaited). */
async function stored(key: string, check: (value: string | null) => boolean) {
  let value: string | null = null;
  for (let i = 0; i < 100 && !check((value = await Storage.getItem(key))); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check(value)).toBe(true);
  return value;
}


test("a Koi kept without a token (the web page's, never paired) waits for a code, not tried", async () => {
  const net = network();
  net.add("desk", "a:1");
  const { store } = memoryMachines([{ id: "lan:a:1", kind: "koi", name: "a:1", routes: [{ via: "lan", address: "a:1" }] }]);
  const machines = registry(net, store);
  await until(() => machines.states()["lan:a:1"]?.unpaired === true);
  expect(net.opened).toEqual([]);
  // Its code pairs it, as any.
  const host = await machines.pair({ via: "lan", address: "a:1" }, "424242");
  expect([host.id, host.connection?.(), net.opened]).toEqual(["desk", "connected", ["a:1"]]);
});

test("the web page always lists the Koi serving it, keeping its token under whatever id that Koi has", async () => {
  const fresh = webMachineStore("desk:7650");
  await fresh.loaded;
  // No token yet: listed without one (reached, refused, and so asking for a code).
  expect(fresh()).toEqual([{ id: "lan:desk:7650", kind: "koi", name: "desk:7650", routes: [{ via: "lan", address: "desk:7650" }] }]);
  try {
    await Storage.setItem("web-token", JSON.stringify("kept"));
    const store = webMachineStore("desk:7650");
    await store.loaded;
    expect(store()).toEqual([{ id: "lan:desk:7650", kind: "koi", name: "desk:7650", routes: [{ via: "lan", address: "desk:7650" }], token: "kept" }]);
    store.set([{ id: "desk", kind: "koi", name: "desk", routes: [{ via: "lan", address: "desk:7650" }], token: "new" }]);
    await stored("web-token", (value) => value === JSON.stringify("new"));
    store.set([]);
    await stored("web-token", (value) => value === JSON.stringify(""));
    expect(store().map((machine) => machine.id)).toEqual(["lan:desk:7650"]);
  } finally {
    await Storage.removeItem("web-token");
  }
});

test("forgetting one machine leaves another's host, state and sessions as they were", async () => {
  const net = network();
  net.add("echo", "e:1");
  const deskHost = net.add("desk", "a:1");
  await deskHost.addWorkspace("/work");
  const session = await deskHost.createSession("/work");
  const echo: Machine = { id: "echo", kind: "koi", name: "echo", routes: [{ via: "lan", address: "e:1" }], token: "token" };
  const { store } = memoryMachines([echo, desk()]);
  net.set("e:1", false);
  const machines = registry(net, store, { delay: () => 5 });
  await until(() => machines.states()["desk"]?.host?.connection?.() === "connected");
  const host = machines.states()["desk"]?.host;
  expect(host?.sessions().map((each) => each.id)).toEqual([session]);
  await machines.forget("echo");
  expect(machines.machines().map((each) => each.id)).toEqual(["desk"]);
  expect(machines.states()["desk"]?.host).toBe(host);
  expect(host?.connection?.()).toBe("connected");
  expect(host?.sessions().map((each) => each.id)).toEqual([session]);
  expect(host?.workspaces()).toEqual(["/work"]);
});

test("forgetting one kept machine keeps the other in Storage", async () => {
  const net = network();
  net.add("echo", "e:1");
  net.add("desk", "a:1");
  const echo: Machine = { id: "echo", kind: "koi", name: "echo", routes: [{ via: "lan", address: "e:1" }], token: "token" };
  await Storage.setItem("machines", JSON.stringify([echo, desk()]));
  try {
    net.set("e:1", false);
    const store = machineStore();
    const machines = registry(net, store, { delay: () => 5 });
    await until(() => machines.states()["desk"]?.host?.connection?.() === "connected");
    await machines.forget("echo");
    await stored("machines", (value) => value === JSON.stringify([desk()]));
    expect(machines.machines().map((each) => each.id)).toEqual(["desk"]);
  } finally {
    await Storage.removeItem("machines");
  }
});
