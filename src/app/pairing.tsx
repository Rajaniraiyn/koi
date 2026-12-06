// Pairing, two ways. Show pairing code (QR icon): how phones, other machines
// and browsers pair with this desktop, or, in its own browser, with the desktop
// serving the page. Add a machine (`add-machine.tsx`): a Koi from its address
// and code, or an SSH machine. The web build is paired with the Koi serving it
// alone: without a token (its machine unpaired) it asks for the code.
import { signal, Text, View } from "nsh";
import { actionFor } from "../sidebar/machine";
import { machineList, pair, pairing, restored } from "../sync/machines";
import { pairUrl } from "../sync/server";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { messageOf } from "../lib/errors";
import { web } from "../lib/platform";
import { AddMachineDialog } from "./add-machine";
import { pairingDialog } from "./nav";
import { QrCode } from "./qr-code";

const close = () => pairingDialog.set(undefined);

export function PairingCodeDialog() {
  return (
    <Dialog open={pairingDialog() === "code"} onClose={close} accessibilityLabel="Pairing code">
      <If when={pairing()} else={<Text class="text-muted-foreground">No pairing code here</Text>}>
        {(at) => (
          <View class="items-center gap-2">
            <Text class="text-lg font-semibold text-foreground">Pair a device</Text>
            <QrCode value={pairUrl(at())} size={176} accessibilityLabel="Pairing QR code" />
            <Text class="text-center text-sm text-muted-foreground">Scan this QR code with the phone's camera, or connect from the other device with:</Text>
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
    <If when={web}>
      <BrowserPairing />
    </If>
  </>
);

/** The web page's one machine: the Koi serving it. */
const served = () => machineList()[0];

/**
 * Whether the page's machine waits for a code: it refused its token, or, once the kept ones are in, it has no host and
 * is not being reached (no token to try).
 */
const needsCode = () => {
  const state = served()?.state;
  return restored() && !!state && (!!state.unpaired || (!state.host && !state.error && !state.retrying));
};

/** The web build's pairing screen: this browser and the Koi serving it, from the code that desktop shows. */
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
