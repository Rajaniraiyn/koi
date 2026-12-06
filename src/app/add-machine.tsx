// Add machine: one dialog, two ways in. A Koi on the network, from its address and the code it shows (a pairing link
// that failed opens it filled in, saying why); or an SSH machine, from `~/.ssh/config`'s hosts or a typed
// `user@host`. Choosing an SSH machine asks whether Koi runs there: if it does, using that Koi (its sessions live
// there) is the default and using its claude and codex from here the alternative; if not, only the latter. Only a
// device that runs agents reaches SSH machines (`runsAgents`: no phone, no browser), so elsewhere there is only the Koi way.
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { Fish, Terminal } from "nsh-icon-lucide";
import type { Host } from "../host";
import { messageOf } from "../lib/errors";
import { runsAgents } from "../lib/platform";
import { Segmented } from "../settings/parts";
import type { SshMode } from "../sync/machine";
import { addSsh, pair, pairingLinkFailure, probeSsh, sshTargets } from "../sync/machines";
import { Button, inDialogOrder } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { focusRing } from "../ui/states";
import { pairingDialog } from "./nav";

/** What the dialog asks of the app's machines: a preview or a test gives its own. */
export type MachineCalls = {
  pair(address: string, code: string): Promise<Host>;
  sshTargets: typeof sshTargets;
  probeSsh: typeof probeSsh;
  addSsh: typeof addSsh;
};
const machineCalls: MachineCalls = { pair, sshTargets, probeSsh, addSsh };

type Way = "koi" | "ssh";
const ways = [
  { id: "koi", label: "Koi", icon: Fish },
  { id: "ssh", label: "SSH", icon: Terminal },
] satisfies { id: Way; label: string; icon: string }[];

type Choice<Id extends string> = { id: Id; label: string; detail?: string };

/** A choice of a few, one under another, each with what it means under its label. */
function Choices<Id extends string>(props: { label: string; options: Choice<Id>[]; value?: Id; onChange: (id: Id) => void }) {
  return (
    <RadioGroup accessibilityLabel={props.label} class="rounded-(--radius-control) border border-input">
      <Each of={props.options} key={(option) => option.id}>
        {(option) => (
          <Radio
            checked={props.value === option().id}
            onChange={() => props.onChange(option().id)}
            accessibilityLabel={option().label}
            class={`group min-h-(--control-sm) gap-0.5 border-t border-input px-3 py-2 first:border-t-0 hover:bg-hover checked:bg-selected ${focusRing}`}
          >
            <Text class="text-sm text-foreground">{option().label}</Text>
            <If when={option().detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}

/** How an SSH machine can be driven, as the dialog words it: the Koi there only when it was found. */
const modes = (koi: boolean): Choice<SshMode>[] => [
  ...(koi ? [{ id: "koi" as const, label: "Use the Koi running there", detail: "Sessions live there, and go on when this device disconnects." }] : []),
  { id: "system", label: "Use its claude and codex from here", detail: "Sessions are kept on this device. The machine needs ssh, git and the agents." },
];

const close = () => pairingDialog.set(undefined);

export function AddMachineDialog(props: { calls?: MachineCalls }) {
  const calls = () => props.calls ?? machineCalls;
  const way = signal<Way>("koi");
  const address = signal("");
  const code = signal("");
  const target = signal("");
  const targets = signal<string[]>([]);
  /** What probing `target` found: whether Koi runs there. */
  const found = signal<{ target: string; koi: boolean }>();
  const mode = signal<SshMode>("system");
  const error = signal("");
  /** What the dialog is doing now, as its button says; none while it waits for the user. */
  const busy = signal<string>();

  // A failed pairing link opens the dialog with what it carried, and why it failed.
  effect(() => {
    const failed = pairingLinkFailure();
    if (!failed) return;
    untracked(() => {
      way.set("koi");
      address.set(failed.address);
      code.set(failed.code);
      error.set(failed.error);
      pairingLinkFailure.set(undefined);
    });
  });
  // The hosts of `~/.ssh/config`, asked once the SSH way is shown.
  let asked = false;
  effect(() => {
    if (way() !== "ssh" || pairingDialog() !== "connect" || asked) return;
    asked = true;
    void untracked(calls)
      .sshTargets()
      .then(targets.set, () => {});
  });

  const done = () => {
    close();
    for (const field of [address, code, target]) field.set("");
    found.set(undefined);
    error.set("");
  };
  /** Runs `work` as `what`, showing its failure under the fields. */
  const run = (what: string, work: () => Promise<unknown>) => {
    if (busy()) return;
    busy.set(what);
    error.set("");
    return work()
      .catch((reason) => error.set(messageOf(reason)))
      .finally(() => busy.set(undefined));
  };

  const connect = () => {
    const [where, secret] = [address().trim(), code().trim()];
    if (where && secret) void run("Connecting…", () => calls().pair(where, secret).then(done));
  };
  /** Asks whether Koi runs on `typed`, which then waits for its mode to be chosen. */
  const check = (typed: string) => {
    const chosen = typed.trim();
    if (!chosen) return;
    target.set(chosen);
    found.set(undefined);
    void run("Checking…", () =>
      calls()
        .probeSsh(chosen)
        .then(({ koi }) => {
          // The destination changed while it was asked: this answer is for another.
          if (target() !== chosen) return;
          found.set({ target: chosen, koi });
          mode.set(koi ? "koi" : "system");
        }),
    );
  };
  const add = () => {
    const at = found();
    if (at) void run("Adding…", () => calls().addSsh(at.target, mode()).then(done));
  };

  const ssh = () => way() === "ssh";
  const submit = () => (!ssh() ? connect() : found() ? add() : check(target()));
  const ready = () => (ssh() ? !!target().trim() : !!address().trim() && !!code().trim());
  const primary = () => (!ssh() ? "Connect" : found() ? "Add" : "Continue");

  return (
    <Dialog open={pairingDialog() === "connect"} onClose={close} accessibilityLabel="Add a machine">
      <Text class="text-lg font-semibold text-foreground">Add a machine</Text>
      <If when={runsAgents}>
        <Segmented label="Way to add a machine" options={ways} value={way()} onChange={(id) => (way.set(id), error.set(""))} />
      </If>
      <If
        when={ssh()}
        else={
          <>
            <Text class="text-sm text-muted-foreground">On that machine, Show pairing code gives its address and code. On a phone, scan its QR code with the camera instead.</Text>
            {/* The address first, as it opens; a failed pairing link's, filled in, leaves the code to check. */}
            <Input
              value={address()}
              onChange={({ value }) => address.set(value)}
              onSubmit={connect}
              placeholder="Address (192.168.1.20:7650)"
              accessibilityLabel="Address"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              autoFocus={!address()}
            />
            <Input value={code()} onChange={({ value }) => code.set(value)} onSubmit={connect} placeholder="Pairing code" accessibilityLabel="Pairing code" keyboardType="number-pad" returnKeyType="go" autoFocus={Boolean(address())} />
          </>
        }
      >
        <Text class="text-sm text-muted-foreground">Koi connects with this machine's ssh, so your ~/.ssh/config, keys and agent apply. Pick a host, or type user@host.</Text>
        <If when={targets().length}>
          <Scroll class="max-h-40">
            <Choices label="Hosts" options={targets().map((id) => ({ id, label: id }))} value={target()} onChange={check} />
          </Scroll>
        </If>
        <Input
          value={target()}
          onChange={({ value }) => (target.set(value), found.set(undefined))}
          onSubmit={() => check(target())}
          placeholder="user@host"
          accessibilityLabel="SSH destination"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
        />
        <If when={found()}>
          {(at) => (
            <View class="gap-1.5">
              <Text class="text-sm text-muted-foreground">{at().koi ? `Koi runs on ${at().target}.` : `Koi does not run on ${at().target}.`}</Text>
              <Choices label="How to use it" options={modes(at().koi)} value={mode()} onChange={mode.set} />
            </View>
          )}
        </If>
      </If>
      <If when={error()}>{(text) => <Text class="text-sm text-destructive">{text()}</Text>}</If>
      <View class="flex-row items-center justify-end gap-2">
        {inDialogOrder([<Button label="Cancel" onPress={close} />, <Button variant="primary" label={busy() ?? primary()} disabled={!ready() || !!busy()} onPress={submit} />])}
      </View>
    </Dialog>
  );
}
