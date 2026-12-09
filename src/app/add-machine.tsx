// Add a machine: a Koi from its address and code (a failed pairing link opens it filled in), or an
// SSH machine from `~/.ssh/config` or a typed `user@host`, used through the Koi there or its own
// claude and codex. Only devices that run agents (`hostsAgents`) reach SSH machines.
import { batch, computed, effect, resource, safeArea, Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import type { Host } from "../host";
import { parsePairingLink } from "../host/pairing";
import { messageOf } from "../lib/errors";
import { hardwareKeyboard, inputListeners } from "../lib/input";
import { conventions, hostsAgents } from "../lib/traits";
import { Segmented } from "../ui/segmented";
import type { SshMode } from "../sync/machine";
import { addSsh, pair, pairingLinkFailure, probeSsh, sshTargets } from "./machines";
import { overlayForm } from "../ui/surface";
import { Button, inDialogOrder } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { inset } from "../ui/scale";
import { BottomSheet } from "../ui/sheet";
import { focusRing, hover, press } from "../ui/states";
import { pairingDialog } from "./nav";
import { defaultPort } from "../sync/pairing-server";
import * as icon from "../ui/icon";

/** What the dialog asks of the app's machines; previews and tests give their own. */
export type MachineCalls = {
  pair(address: string, code: string): Promise<Host>;
  sshTargets: typeof sshTargets;
  probeSsh: typeof probeSsh;
  addSsh: typeof addSsh;
};
const machineCalls: MachineCalls = { pair, sshTargets, probeSsh, addSsh };
const pairingLinkPrefix = /^koi:\/\//i;

type Way = "koi" | "ssh";
const ways = [
  { id: "koi", label: "Koi", icon: icon.koi },
  { id: "ssh", label: "SSH", icon: icon.terminal },
] satisfies { id: Way; label: string; icon: string }[];

type Choice<Id extends string> = { id: Id; label: string; detail?: string };

function Choices<Id extends string>(props: { label: string; options: Choice<Id>[]; value?: Id; onChange: (id: Id) => void }) {
  return (
    <RadioGroup accessibilityLabel={props.label} class="rounded-(--radius-control) border-(length:--hairline) border-input">
      <Each of={props.options} key={(option) => option.id}>
        {(option) => (
          <Radio
            checked={props.value === option().id}
            onChange={() => props.onChange(option().id)}
            accessibilityLabel={option().label}
            class={`group min-h-(--control-sm) gap-0.5 border-t-(length:--hairline) border-input px-3 py-2 first:border-t-0 ${hover("hover:bg-hover")} ${press.fill()} checked:bg-selected ${focusRing}`}
          >
            <Text class="text-sm text-foreground">{option().label}</Text>
            <If when={option().detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}

const modes = (koi: boolean): Choice<SshMode>[] => [
  ...(koi ? [{ id: "koi" as const, label: "Use the Koi running there", detail: "Sessions live there, and go on when this device disconnects." }] : []),
  { id: "system", label: "Use its claude and codex from here", detail: "Sessions are kept on this device. The machine needs ssh, git and the agents." },
];

export function AddMachineDialog(props: { calls?: MachineCalls }) {
  const calls = () => props.calls ?? machineCalls;
  const open = computed(() => pairingDialog() === "connect");
  // Decided as it opens (`ui/surface.ts`): the bottom sheet for a hand on the glass in a compact width, else the dialog.
  const form = computed<"sheet" | "dialog" | undefined>((was) =>
    open() ? (was ?? (untracked(() => overlayForm("form")) === "popup" ? "dialog" : "sheet")) : undefined,
  );
  const close = () => {
    if (open()) pairingDialog.set(undefined);
  };
  const way = signal<Way>("koi");
  const ssh = () => way() === "ssh";
  const address = signal("");
  const code = signal("");
  const target = signal("");
  const found = signal<{ target: string; koi: boolean }>();
  const mode = signal<SshMode>("system");
  const error = signal("");
  /** What the dialog is doing now, as its button says. */
  const busy = signal<string>();
  let revision = 0;
  const edit = (change: () => void) => batch(() => {
    revision++;
    error.set("");
    change();
  });
  effect(() => {
    if (open()) return () => { revision++; };
  });

  // A failed pairing link opens the dialog with what it carried and why it failed.
  effect(() => {
    const failed = pairingLinkFailure();
    if (!failed) return;
    batch(() => {
      revision++;
      way.set("koi");
      address.set(failed.address);
      code.set(failed.code);
      error.set(failed.error);
      pairingLinkFailure.set(undefined);
    });
  });
  // The configured hosts are optional. A typed destination still works if the listing fails.
  const targets = resource<boolean, string[]>(() => open() && ssh(), () => calls().sshTargets(), { initialValue: [] });

  const done = () => {
    for (const field of [address, code, target]) field.set("");
    found.set(undefined);
    close();
  };
  const run = async <T,>(what: string, work: () => Promise<T>, apply: (result: T) => void) => {
    if (!open() || busy()) return;
    const started = revision;
    const current = () => open() && revision === started;
    batch(() => {
      busy.set(what);
      error.set("");
    });
    try {
      const result = await work();
      if (current()) batch(() => apply(result));
    } catch (reason) {
      if (current()) error.set(messageOf(reason));
    } finally {
      busy.set(undefined);
    }
  };

  const endpoint = () => {
    const value = address().trim();
    return pairingLinkPrefix.test(value) ? "" : value;
  };
  const connect = () => {
    const [where, secret] = [endpoint(), code().trim()];
    if (where && secret) void run("Connecting…", () => calls().pair(where, secret), done);
  };
  const enterAddress = (value: string) => edit(() => {
    if (!pairingLinkPrefix.test(value.trimStart())) {
      address.set(value);
      return;
    }
    const link = parsePairingLink(value);
    if (!link) {
      address.set(value);
      error.set("This pairing link is invalid.");
      return;
    }
    address.set(link.address);
    code.set(link.code);
  });
  const chooseTarget = (value: string) => edit(() => {
    target.set(value);
    found.set(undefined);
  });
  const check = (typed: string) => {
    const chosen = typed.trim();
    if (!chosen || busy()) return;
    chooseTarget(chosen);
    void run("Checking…", () => calls().probeSsh(chosen), ({ koi }) => {
      found.set({ target: chosen, koi });
      mode.set(koi ? "koi" : "system");
    });
  };
  const add = () => {
    const at = found();
    if (at) void run("Adding…", () => calls().addSsh(at.target, mode()), done);
  };

  const submit = () => (!ssh() ? connect() : found() ? add() : check(target()));
  const ready = () => (ssh() ? !!target().trim() : !!endpoint() && !!code().trim());
  const primary = () => busy() ?? (!ssh() ? "Connect" : found() ? "Add" : "Continue");

  const title = "Add a machine";
  const body = () => (
    <>
      <Text role="header" class="text-lg font-semibold text-foreground">{title}</Text>
      <If when={hostsAgents}>
        <Segmented label="Way to add a machine" options={ways} value={way()} onChange={(id) => edit(() => way.set(id))} />
      </If>
      <If
        when={ssh()}
        else={
          <>
            <Text class="text-sm text-muted-foreground">
              Enter the address and code shown on the other machine, or paste its pairing link into Address.
            </Text>
            <Input
              value={address()}
              onChange={({ value }) => enterAddress(value)}
              onSubmit={connect}
              placeholder={`Address (192.168.1.20:${defaultPort})`}
              accessibilityLabel="Address"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              autoFocus={hardwareKeyboard() && !address()}
            />
            <Input value={code()} onChange={({ value }) => edit(() => code.set(value))} onSubmit={connect} placeholder="Pairing code" accessibilityLabel="Pairing code" keyboardType="number-pad" returnKeyType="go" autoFocus={hardwareKeyboard() && Boolean(address())} />
          </>
        }
      >
        <Text class="text-sm text-muted-foreground">Koi connects with this machine's ssh, so your ~/.ssh/config, keys and agent apply. Pick a host, or type user@host.</Text>
        <If when={targets().length > 0}>
          <Scroll class="max-h-40 shrink">
            <Choices label="Hosts" options={targets().map((id) => ({ id, label: id }))} value={target()} onChange={check} />
          </Scroll>
        </If>
        <Input
          value={target()}
          onChange={({ value }) => chooseTarget(value)}
          onSubmit={submit}
          placeholder="user@host"
          accessibilityLabel="SSH destination"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
        />
        <If when={found()}>
          {(at) => (
            <View class="gap-1.5">
              <Text accessibilityLiveRegion="polite" class="text-sm text-muted-foreground">{at().koi ? `Koi runs on ${at().target}.` : `Koi does not run on ${at().target}.`}</Text>
              <Choices label="How to use it" options={modes(at().koi)} value={mode()} onChange={(value) => edit(() => mode.set(value))} />
            </View>
          )}
        </If>
      </If>
      <If when={error()}>{(text) => <Text accessibilityLiveRegion="polite" class="text-sm text-destructive">{text()}</Text>}</If>
    </>
  );
  const actions = () => (
    <View class="flex-row items-center justify-end gap-2">
      {inDialogOrder([
        <Button label="Cancel" accessibilityLabel="Cancel" onPress={close} />,
        <Button variant="primary" label={primary()} accessibilityLabel={primary()} disabled={!ready() || !!busy()} onPress={submit} />,
      ])}
    </View>
  );
  return (
    <>
      <Dialog open={form() === "dialog"} onClose={close} accessibilityLabel={title}>
        <View class="shrink gap-3" {...inputListeners}>
          {body()}
          {actions()}
        </View>
      </Dialog>
      <BottomSheet
        open={form() === "sheet"}
        onOpenChange={(open) => !open && close()}
        accessibilityLabel={title}
        maxHeight={windowSize().height - safeArea().top}
        footer={<View class={`${inset.sheet} pt-2 pb-5`}>{actions()}</View>}
      >
        <Scroll class="shrink" contentClass={`gap-3 ${inset.sheet} pt-5 pb-1`} keyboardDismissMode={conventions.keyboardDismiss} {...inputListeners}>{body()}</Scroll>
      </BottomSheet>
    </>
  );
}
