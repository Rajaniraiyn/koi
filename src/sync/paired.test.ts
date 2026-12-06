import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { messageOf } from "../lib/errors";
import { type Admit, type Channel, loopback, OfflineError, serve } from ".";
import { pairedMachines } from "./paired";
import { echoHarnesses, memoryStore, until } from "./testing";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);

/** Machines on a pretend network: each address serves its host while `up`; `drop` cuts every connection to it. */
function network() {
  const machines = new Map<string, { host: ReturnType<typeof createHost>; up: boolean; open: Channel[] }>();
  return {
    add(address: string, name: string) {
      machines.set(address, { host: createHost(name, echoHarnesses), up: true, open: [] });
      return machines.get(address)?.host;
    },
    set(address: string, up: boolean) {
      const machine = machines.get(address);
      if (!machine) return;
      machine.up = up;
      if (!up) machine.open.splice(0).forEach((channel) => channel.close());
    },
    async open(address: string): Promise<Channel> {
      const machine = machines.get(address);
      if (!machine?.up) throw new Error(`Could not reach ${address}`);
      const [here, there] = loopback();
      serve(machine.host, here, admit);
      machine.open.push(here);
      return there;
    },
  };
}

test("a pairing made before the saved ones load (a link that launched the app) keeps them", async () => {
  const net = network();
  net.add("a:1", "old");
  net.add("b:1", "new");
  const { store, saved, load } = memoryStore([{ address: "a:1", token: "token" }], true);
  const paired = pairedMachines({ open: net.open, store });
  const pairing = paired.pair("b:1", "424242");
  await until(() => Boolean(paired.remotes()["b:1"]?.host));
  load();
  const host = await pairing;
  expect(host.name).toBe("new");
  expect(saved.at(-1)?.map((each) => each.address).sort()).toEqual(["a:1", "b:1"]);
  await until(() => Boolean(paired.remotes()["a:1"]?.host?.connected()));
  expect(paired.pairings().map((each) => each.address).sort()).toEqual(["a:1", "b:1"]);
});

test("while a lost machine is retried a send waits for it; once the tries run out it fails at once", async () => {
  const net = network();
  net.add("a:1", "desk");
  const paired = pairedMachines({ open: net.open, store: memoryStore().store, delay: () => 20, attempts: 2 });
  const host = await paired.pair("a:1", "424242");
  const id = await host.createSession("/work");

  net.set("a:1", false);
  await until(() => host.connection() === "reconnecting");
  // Sent while it reconnects: it waits, then goes once the machine is back.
  let sent = false;
  const sending = host.send(id, "hi").then(() => (sent = true));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(sent).toBe(false);
  net.set("a:1", true);
  await sending;
  expect(host.connection()).toBe("connected");
  await until(() => host.chat(id).messages.length === 2);

  // Down for good: after its tries it is offline, and a send fails at once.
  net.set("a:1", false);
  await until(() => host.connection() === "offline");
  expect(paired.remotes()["a:1"]?.retrying).toBe(false);
  const failure = await host.send(id, "again").then(() => undefined, (error: unknown) => error);
  expect(failure instanceof OfflineError).toBe(true);
  expect(messageOf(failure)).toBe("desk is offline");

  // A send that waited when the tries ran out fails too, rather than hang.
  net.set("a:1", true);
  await paired.retryNow("a:1");
  expect(host.connection()).toBe("connected");
  net.set("a:1", false);
  await until(() => host.connection() === "reconnecting");
  const waited = host.send(id, "later").then(() => "sent", messageOf);
  expect(await waited).toBe("desk is offline");
});

test("a call made while the channel is closed never hangs: Reconnect (the mirror's retry) brings it back", async () => {
  const net = network();
  net.add("a:1", "desk");
  const paired = pairedMachines({ open: net.open, store: memoryStore().store, delay: () => 5, attempts: 1 });
  const host = await paired.pair("a:1", "424242");
  net.set("a:1", false);
  await until(() => host.connection() === "offline");
  net.set("a:1", true);
  host.retry?.();
  await until(() => host.connection() === "connected");
  expect(await host.folders("/")).toBeTruthy();
});

test("a machine that forgot this device refuses its token: it stays listed as unpaired, is not retried, and pairs again with a code", async () => {
  const net = network();
  net.add("a:1", "desk");
  const { store, saved } = memoryStore([{ address: "a:1", token: "stale" }]);
  const paired = pairedMachines({ open: net.open, store, delay: () => 5 });
  await until(() => paired.remotes()["a:1"]?.unpaired === true);
  expect(paired.remotes()["a:1"]).toMatchObject({ error: "Wrong or expired pairing code", retrying: false });
  expect(paired.pairings()).toEqual([{ address: "a:1", token: "stale" }]);
  await expect(paired.retryNow("a:1")).rejects.toThrow("Wrong or expired pairing code");
  paired.retryAll();
  expect(paired.remotes()["a:1"]).toMatchObject({ unpaired: true, retrying: false });
  expect(paired.remotes()["a:1"]?.host).toBeUndefined();
  // Paired again with the code, it is a machine like any other.
  const host = await paired.pair("a:1", "424242");
  expect(host.connected()).toBe(true);
  expect(paired.remotes()["a:1"]?.unpaired).toBe(false);
  expect(saved.at(-1)).toEqual([{ address: "a:1", token: "token" }]);
});
