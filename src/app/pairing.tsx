// Pairing: the pairing-code dialog, and the connect dialog (add a machine, plus the web build's
// pairing screen for the Koi serving it).
import { signal, Text, View } from "nsh";
import { actionFor } from "../sidebar/machine";
import { machineList, pair, pairing, restored } from "./machines";
import { pairUrl } from "../host/pairing";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { messageOf } from "../lib/errors";
import { inPage } from "../lib/traits";
import { AddMachineDialog } from "./add-machine";
import { pairingDialog } from "./nav";
import { QrCode, qrSizes } from "./qr-code";

const close = () => pairingDialog.set(undefined);

export function PairingCodeDialog() {
  return (
    <Dialog open={pairingDialog() === "code"} onClose={close} accessibilityLabel="Pairing code">
      <If when={pairing()} else={<Text class="text-muted-foreground">No pairing code here</Text>}>
        {(at) => (
          <View class="items-center gap-2">
            <Text class="text-lg font-semibold text-foreground">Pair a device</Text>
            <QrCode value={pairUrl(at())} size={qrSizes.dialog} accessibilityLabel="Pairing QR code" />
            <Text class="text-center text-sm text-muted-foreground">Scan the QR code to open its pairing link. If your scanner shows text, copy it into Address in Koi. You can also enter the address and code below.</Text>
            <Text class="font-mono text-foreground">{`${at().address} · ${at().code}`}</Text>
            <Text class="text-xs text-muted-foreground">The code works once, for five minutes.</Text>
          </View>
        )}
      </If>
      <View class="flex-row justify-end">
        <Button variant="primary" label="Done" onPress={close} />
      </View>
    </Dialog>
  );
}

/** The dialog the app's "Add a machine" opens, and on the web the page's own pairing screen. */
export const ConnectDialog = () => (
  <>
    <AddMachineDialog />
    <If when={inPage}>
      <BrowserPairing />
    </If>
  </>
);

/** The web page's one machine: the Koi serving it. */
const served = () => machineList()[0];

/** Whether the page's machine waits for a code: it refused its token, or it has no host and is not being reached. */
const needsCode = () => {
  const state = served()?.state;
  return restored() && !!state && (!!state.unpaired || (!state.host && !state.error && !state.retrying));
};

function BrowserPairing() {
  const code = signal("");
  const error = signal("");
  const pending = signal(false);
  const submit = () => {
    const where = served()?.where;
    if (!where || !code().trim() || pending()) return;
    pending.set(true);
    error.set("");
    pair(where, code().trim())
      .then(() => code.set(""), (reason) => error.set(messageOf(reason)))
      .finally(() => pending.set(false));
  };
  return (
    <Dialog open={needsCode()} onClose={() => {}} accessibilityLabel="Pair this browser">
      <Text class="text-lg font-semibold text-foreground">Pair this browser with Koi</Text>
      <Text class="text-sm text-muted-foreground">
        {`On the computer running Koi (${served()?.where ?? "this page's server"}), choose Pair a device and enter its code here.`}
      </Text>
      <Input value={code()} onChange={({ value }) => code.set(value)} onSubmit={submit} placeholder="Pairing code" accessibilityLabel="Pairing code" keyboardType="number-pad" returnKeyType="go" autoFocus />
      <If when={error()}>{(text) => <Text class="text-sm text-destructive">{text()}</Text>}</If>
      <View class="flex-row items-center justify-end gap-2">
        <If when={served()}>{(machine) => <Text class="flex-1 text-xs text-muted-foreground">{actionFor(machine().state).status}</Text>}</If>
        <Button variant="primary" label={pending() ? "Pairing…" : "Pair"} disabled={!code().trim() || pending()} onPress={submit} />
      </View>
    </Dialog>
  );
}
