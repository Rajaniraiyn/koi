// The sign-in sheet: when ssh asks a machine's user to sign in (a password, a passphrase, whether to trust a host), the
// terminal it asks in (`MachineState.signIn.terminal`) is shown here, in nsh's `Terminal`, so the answer goes straight
// to ssh. It closes once the machine's sign-in is over. Dismissed, it stays away until the machine asks again (its
// status line offers Sign in).
import { cleanup, computed, signal, Text, View } from "nsh";
import { Terminal } from "nsh/base";
import type { Pty } from "../native/pty";
import type { MachineEntry } from "../sync/machine";
import { machineList } from "../sync/machines";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

/** `terminal`'s output drawn, and what is typed (and the size of the view) given back to it. */
function SignInTerminal(props: { terminal: Pty }) {
  let stop = () => {};
  cleanup(() => stop());
  return (
    <Terminal
      ref={(view) => {
        // Output that came before this view (ssh's first prompt) arrives at once.
        stop = props.terminal.onData((data) => view.write(data));
        view.focus();
      }}
      accessibilityLabel="Sign-in terminal"
      onData={({ data }) => props.terminal.write(data)}
      onResize={({ cols, rows }) => props.terminal.resize(cols, rows)}
      class="h-64 rounded-(--radius-control) border border-border bg-background pl-2 pt-1"
    />
  );
}

/** The sheet for the first machine whose sign-in is under way; `machines` lists them (the app's by default). */
export function SignInSheet(props: { machines?: () => MachineEntry[] }) {
  /** The terminal the user dismissed. */
  const dismissed = signal<Pty>();
  const asking = computed(() => (props.machines ?? machineList)().find((machine) => machine.state.signIn?.terminal && machine.state.signIn.terminal !== dismissed()));
  const terminal = computed(() => asking()?.state.signIn?.terminal);
  return (
    <Dialog
      open={!!terminal()}
      onClose={() => dismissed.set(terminal())}
      accessibilityLabel="Sign in"
      class="m-auto w-full max-w-2xl shrink gap-3 rounded-(--radius) border border-border bg-popover p-5 shadow-2xl"
    >
      <Text role="header" class="text-lg font-semibold text-foreground">{`Sign in to ${asking()?.name ?? ""}`}</Text>
      <Text class="text-sm text-muted-foreground">Answer ssh's question below: a password, a passphrase or whether to trust this host. What you type goes straight to ssh.</Text>
      <If when={terminal()}>{(pty) => <SignInTerminal terminal={pty()} />}</If>
      <View class="flex-row justify-end">
        <Button label="Cancel" onPress={() => dismissed.set(terminal())} />
      </View>
    </Dialog>
  );
}
