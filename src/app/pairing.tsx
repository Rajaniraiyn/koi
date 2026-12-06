// Pairing, two ways. Show pairing code (QR icon): how phones, other machines
// and browsers pair with this desktop, or, in its own browser, with the desktop
// serving the page. Connect to a machine (link icon): pair with another one
// from its address and code, or by opening its QR code's link. The web build
// pairs only with the Koi on the machine serving it: without a token it asks
// for the code.
// A second Koi on a machine says where the first one is.
import { effect, signal, Text, untracked, View } from "nsh";
import { alreadyRunning, pair, pairBrowser, pairing, pairingLinkFailure, servingMachine, webPairingError, webPhase } from "../sync/machines";
import { pairingDialog } from "./nav";
import { pairUrl } from "../sync/server";
import { Button, inDialogOrder } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { QrCode } from "./qr-code";

const close = () => pairingDialog.set(undefined);
const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

export function PairingCodeDialog() {
  return (
    <>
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
      <Dialog open={!!alreadyRunning} onClose={() => {}} accessibilityLabel="Koi is already running">
        <Text class="text-lg font-semibold text-foreground">Koi is already running</Text>
        <Text class="text-sm text-muted-foreground">
          {`Another Koi on this machine (port ${alreadyRunning ?? ""}) runs its agents: use that one, or Koi's web build, which connects to it.`}
        </Text>
      </Dialog>
    </>
  );
}

export function ConnectDialog() {
  return servingMachine ? <BrowserPairing /> : <MachinePairing />;
}

/** Another machine, from its address and code; a pairing link that failed opens it filled in, saying why. */
function MachinePairing() {
  const address = signal("");
  const code = signal("");
  const error = signal("");
  const pending = signal(false);
  effect(() => {
    const failed = pairingLinkFailure();
    if (!failed) return;
    untracked(() => {
      address.set(failed.address);
      code.set(failed.code);
      error.set(failed.error);
      pairingLinkFailure.set(undefined);
    });
  });
  const submit = () => {
    if (!address().trim() || !code().trim() || pending()) return;
    pending.set(true);
    error.set("");
    pair(address().trim(), code().trim())
      .then(close, (reason) => error.set(message(reason)))
      .finally(() => pending.set(false));
  };
  return (
    <Dialog open={pairingDialog() === "connect"} onClose={close} accessibilityLabel="Connect to a machine">
      <Text class="text-lg font-semibold text-foreground">Connect to a machine</Text>
      <Text class="text-sm text-muted-foreground">On that desktop, Show pairing code gives its address and code. On a phone, scan the desktop's QR code with the camera instead.</Text>
      {/* The address first, as it opens; a failed pairing link's, filled in, leaves the code to check. */}
      <Input
        value={address()}
        onChange={({ value }) => address.set(value)}
        onSubmit={submit}
        placeholder="Address (192.168.1.20:7650)"
        accessibilityLabel="Address"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        autoFocus={!address()}
      />
      <Input value={code()} onChange={({ value }) => code.set(value)} onSubmit={submit} placeholder="Pairing code" accessibilityLabel="Pairing code" keyboardType="number-pad" returnKeyType="go" autoFocus={Boolean(address())} />
      <If when={error()}>{(text) => <Text class="text-sm text-destructive">{text()}</Text>}</If>
      <View class="flex-row justify-end gap-2">
        {inDialogOrder([
          <Button label="Cancel" onPress={close} />,
          <Button variant="primary" label={pending() ? "Connecting…" : "Connect"} disabled={!address().trim() || !code().trim() || pending()} onPress={submit} />,
        ])}
      </View>
    </Dialog>
  );
}

/** The web build's pairing screen: this browser and the Koi serving it, from the code that desktop shows. */
function BrowserPairing() {
  const code = signal("");
  const error = signal("");
  const pending = signal(false);
  const submit = () => {
    if (!code().trim() || pending()) return;
    pending.set(true);
    error.set("");
    pairBrowser(code())
      .then(() => code.set(""), (reason) => error.set(message(reason)))
      .finally(() => pending.set(false));
  };
  return (
    <Dialog open={webPhase() === "unpaired"} onClose={() => {}} accessibilityLabel="Pair this browser">
      <Text class="text-lg font-semibold text-foreground">Pair this browser with Koi</Text>
      <Text class="text-sm text-muted-foreground">
        {`On the computer running Koi (${servingMachine}), choose Pair a device and enter its code here.`}
      </Text>
      <Input value={code()} onChange={({ value }) => code.set(value)} onSubmit={submit} placeholder="Pairing code" accessibilityLabel="Pairing code" keyboardType="number-pad" returnKeyType="go" autoFocus />
      <If when={error() || webPairingError()}>{(text) => <Text class="text-sm text-destructive">{text()}</Text>}</If>
      <View class="flex-row justify-end">
        <Button variant="primary" label={pending() ? "Pairing…" : "Pair"} disabled={!code().trim() || pending()} onPress={submit} />
      </View>
    </Dialog>
  );
}
