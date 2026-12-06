// A test-only app: the sign-in sheet over one SSH machine that asks to sign in, in a fake terminal (no ssh runs): it
// prints a password prompt, lists what the user typed and the size it was told, and Return ends the sign-in.
import { mount, signal, Text, View } from "nsh";
import type { Pty } from "../native/pty";
import type { MachineEntry } from "../sync/machine";
import { SignInSheet } from "./sign-in";

const typed = signal("");
const size = signal("");
const listening = signal(0);
let first = "desk's password: ";

/** Output ssh printed before anyone listened arrives at the first listener, as the real one's does. */
const machine = signal<MachineEntry>({ id: "ssh:desk", kind: "ssh", name: "desk", where: "desk", state: {} });
const terminal: Pty = {
  write(data) {
    if (data === "\r") return machine.update((now) => ({ ...now, state: {} }));
    typed.update((all) => all + data);
  },
  resize: (cols, rows) => size.set(`${cols}x${rows}`),
  kill() {},
  onData(listener) {
    listening.update((count) => count + 1);
    if (first) (listener(first), (first = ""));
    return () => listening.update((count) => count - 1);
  },
  onExit: () => () => {},
};

machine.update((now) => ({ ...now, state: { signIn: { terminal } } }));

mount(() => (
  <View class="flex-1 bg-background">
    <Text>{`typed: ${typed()}`}</Text>
    <Text>{`size: ${size() ? "set" : "unset"}`}</Text>
    <Text>{`listening: ${listening()}`}</Text>
    <SignInSheet machines={() => [machine()]} />
  </View>
));
