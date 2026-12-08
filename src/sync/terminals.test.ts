import { expect, test } from "nsh/test";
import { createHost, type TerminalEvent } from "../host";
import { localSystem } from "../host/system";
import type { Pty } from "../native/pty";
import { type Admit, type Channel, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "token" ? "token" : undefined);

/** Shells that never run: each records what it is sent, and writes and exits when the test says. */
function fakeShells() {
  const made: { cwd: string; size: [number, number]; typed: string[]; killed: boolean; write(data: string): void; exit(code: number | null): void }[] = [];
  const spawnShell = async (cwd: string, cols: number, rows: number): Promise<Pty> => {
    const data = new Set<(data: string) => void>();
    const exits = new Set<(code: number | null) => void>();
    const shell = {
      cwd,
      size: [cols, rows] as [number, number],
      typed: [] as string[],
      killed: false,
      write: (text: string) => data.forEach((listener) => listener(text)),
      exit: (code: number | null) => exits.forEach((listener) => listener(code)),
    };
    made.push(shell);
    return {
      write: (text) => void shell.typed.push(text),
      resize: (cols, rows) => void (shell.size = [cols, rows]),
      kill: () => void (shell.killed = true),
      onData: (listener) => (data.add(listener), () => void data.delete(listener)),
      onExit: (listener) => (exits.add(listener), () => void exits.delete(listener)),
    };
  };
  return { made, spawnShell };
}

/** What a subscriber heard: the output joined, and the exit if it came. */
const record = () => {
  const heard = { text: "", exit: undefined as number | null | undefined, events: 0 };
  const listener = (event: TerminalEvent) => {
    heard.events++;
    if ("data" in event) heard.text += event.data;
    else if ("exit" in event) heard.exit = event.exit;
  };
  return { heard, listener };
};

test("a host's terminal keeps its output for a subscriber that comes late, and says how it exited", async () => {
  const shells = fakeShells();
  const host = createHost("desk", "desk", echoHarnesses, { ...localSystem(), spawnShell: shells.spawnShell });
  const id = await host.openTerminal("/work", 80, 24);
  expect(shells.made[0]).toMatchObject({ cwd: "/work", size: [80, 24] });
  shells.made[0].write("$ ls\r\n");
  shells.made[0].write("a.txt\r\n");
  const late = record();
  host.terminalOutput(id, late.listener);
  // What it missed, as one write.
  expect(late.heard).toEqual({ text: "$ ls\r\na.txt\r\n", exit: undefined, events: 1 });
  await host.writeTerminal(id, "exit\r");
  await host.resizeTerminal(id, 100, 30);
  expect(shells.made[0].typed).toEqual(["exit\r"]);
  expect(shells.made[0].size).toEqual([100, 30]);
  shells.made[0].exit(0);
  expect(late.heard.exit).toBe(0);
  const after = record();
  host.terminalOutput(id, after.listener);
  expect(after.heard).toMatchObject({ text: "$ ls\r\na.txt\r\n", exit: 0 });
  await host.closeTerminal(id);
  expect(shells.made[0].killed).toBe(true);
  const closed = record();
  host.terminalOutput(id, closed.listener);
  expect(closed.heard).toMatchObject({ text: "", exit: null });
});

test("a paired device opens a terminal on the host, types in it, and sees it live", async () => {
  const shells = fakeShells();
  const host = createHost("desk", "desk", echoHarnesses, { ...localSystem(), spawnShell: shells.spawnShell });
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "token");
  const id = await remote.openTerminal("/work", 40, 10);
  const shell = shells.made[0];
  shell.write("before\r\n");
  const phone = record();
  const stop = remote.terminalOutput(id, phone.listener);
  await until(() => phone.heard.text === "before\r\n");
  shell.write("live\r\n");
  await until(() => phone.heard.text === "before\r\nlive\r\n");
  await remote.writeTerminal(id, "pwd\r");
  await remote.resizeTerminal(id, 50, 12);
  expect(shell.typed).toEqual(["pwd\r"]);
  expect(shell.size).toEqual([50, 12]);
  // A second view on the device gets what the device has, without asking the host again.
  const second = record();
  remote.terminalOutput(id, second.listener);
  expect(second.heard.text).toBe("before\r\nlive\r\n");
  stop();
  shell.exit(130);
  await until(() => second.heard.exit === 130);
  expect(phone.heard.exit).toBeUndefined();
  await remote.closeTerminal(id);
  expect(shell.killed).toBe(true);
});

test("a device that reconnects to an older peer picks its terminal up where it left off", async () => {
  const shells = fakeShells();
  const host = createHost("desk", "desk", echoHarnesses, { ...localSystem(), spawnShell: shells.spawnShell });
  const legacy = (channel: Channel): Channel => ({
    ...channel,
    send(text) {
      const event = JSON.parse(text);
      if (event.event !== "terminal" || !("data" in event)) return channel.send(text);
      return channel.send(JSON.stringify({ event: event.event, id: event.id, data: event.data }));
    },
  });
  const [here, there] = loopback();
  serve(host, legacy(here), admit);
  const remote = await connect(there, "token");
  const id = await remote.openTerminal("/work", 80, 24);
  const shell = shells.made[0];
  const phone = record();
  remote.terminalOutput(id, phone.listener);
  shell.write("one\r\n");
  await until(() => phone.heard.text === "one\r\n");
  there.close();
  await until(() => remote.connection() === "reconnecting");
  shell.write("two\r\n");
  const [again, back] = loopback();
  serve(host, legacy(again), admit);
  await remote.reconnect(back);
  shell.write("three\r\n");
  await until(() => phone.heard.text.endsWith("three\r\n"));
  // Nothing twice: only what it missed while away.
  expect(phone.heard.text).toBe("one\r\ntwo\r\nthree\r\n");
});

test("terminal resume keeps live output once when a pruned tail precedes a delayed follow reply", async () => {
  const shells = fakeShells();
  const host = createHost("desk", "desk", echoHarnesses, { ...localSystem(), spawnShell: shells.spawnShell });
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "token");
  try {
    const id = await remote.openTerminal("/work", 80, 24);
    const shell = shells.made[0];
    const phone = record();
    remote.terminalOutput(id, phone.listener);
    const before = "before 🦊\r\n";
    shell.write(before);
    await until(() => phone.heard.text === before);
    there.close();
    await until(() => remote.connection() === "reconnecting");

    // Enough output to omit the prefix when the host replays its bounded tail.
    const pruned = "x".repeat(130 * 1024) + "\n";
    const tail = "retained 🐈\r\n";
    const live = "live 🐦\r\n";
    shell.write(pruned + tail);
    const snapshotEnd = before.length + pruned.length + tail.length;
    const [again, back] = loopback();
    let emitted = false;
    serve(host, {
      ...again,
      send(text) {
        if (!emitted && JSON.parse(text).result === snapshotEnd) {
          emitted = true;
          shell.write(live);
        }
        again.send(text);
      },
    }, admit);
    await remote.reconnect(back);
    await until(() => phone.heard.text === before + tail + live);
    await remote.defaults(); // The follow reply is ahead of this reply on the same channel.
    expect(emitted).toBe(true);
    back.close();
    await until(() => remote.connection() === "reconnecting");

    const [last, client] = loopback();
    serve(host, last, admit);
    await remote.reconnect(client);
    shell.write("new");
    await until(() => phone.heard.text.endsWith("new"));
    expect(phone.heard.text).toBe(before + tail + live + "new");
  } finally {
    remote.close();
  }
});
