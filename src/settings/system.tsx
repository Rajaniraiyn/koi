import { appInfo, keymap, Text, View } from "nsh";
import { Icon } from "../ui/glyph";
import { shortcuts } from "../app/commands";
import { pairingDialog } from "../app/nav";
import { QrCode, qrSizes } from "../app/qr-code";
import { keymapError, keymapFile, keymapFileToEdit, keysOf } from "../lib/keys";
import { LocalFiles } from "../native/files";
import { messageOf } from "../lib/errors";
import { deviceName, inPage as web, hostsAgents as runsAgents } from "../lib/traits";
import { compact } from "../ui/space";
import { rowLarge } from "../ui/scale";
import { act, actionFor, kinds, type Tone } from "../sidebar/machine";
import type { MachineEntry } from "../sync/machine";
import { local, machineList, pairing } from "../app/machines";
import { pairUrl } from "../host/pairing";
import { ActionRow } from "../ui/action-row";
import { Button } from "../ui/button";
import { iconSize } from "../ui/scale";
import { divider, MenuRow, Row, Section, SwitchRow } from "./parts";
import { type Access, accessLabels, accessLevels } from "../harness/access";
import type { Policy } from "../host/delegate/policy";
import { resource } from "nsh";
import { sendKey } from "../theme/preferences";
import { askForget } from "../sidebar/actions";
import { confirm } from "../ui/dialog";
import { notify } from "../ui/toast";
import type { JSX } from "nsh/jsx-runtime";
import * as icon from "../ui/icon";

export function Devices() {
  const isCompact = compact();
  return (
    <>
      <If when={pairing()}>
        {(at) => (
          <Section title="Pair a device" detail="Scan to open the pairing link. If your scanner shows text, copy it into Address in Koi. You can also enter this address and code. The code works once, for five minutes.">
            <View class={`${isCompact() ? "" : "flex-row"} items-center gap-5 p-4`}>
              <View class="rounded-md bg-background p-2">
                <QrCode value={pairUrl(at())} size={isCompact() ? qrSizes.stacked : qrSizes.beside} accessibilityLabel="Pairing QR code" />
              </View>
              <View selectable class="flex-1 gap-3">
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">Code</Text>
                  <Text class="font-mono text-xl tracking-widest text-foreground">{at().code}</Text>
                </View>
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">{machineList()[0]?.name ?? "This machine"}</Text>
                  <Text class="font-mono text-sm text-foreground">{at().address}</Text>
                </View>
              </View>
            </View>
          </Section>
        )}
      </If>
      <Section
        title="Machines"
        detail={web ? undefined : runsAgents ? "Other desktops running Koi, and machines reached over SSH, whose agents this device drives." : "Desktops running Koi, whose agents this device drives."}
        action={web ? undefined : <Button variant="ghost" icon={icon.add} label="Add machine…" onPress={() => pairingDialog.set("connect")} />}
      >
        <Each of={machineList()} key={(machine) => machine.id}>
          {(machine) => <MachineRow machine={machine()} delegation={local?.delegation} />}
        </Each>
        <If when={!machineList().length}>
          <Row icon={icon.desktop} label="No machines yet" detail={runsAgents ? "Add another desktop running Koi." : "Add a desktop running Koi to drive its agents."} />
        </If>
      </Section>
    </>
  );
}

/** A machine, and for a paired Koi where this device runs agents (`delegation`), whether they may delegate to it. */
export function MachineRow(props: { machine: MachineEntry; delegation?: Delegation }) {
  const status = () => actionFor(props.machine.state);
  return (
    <>
      {/* Its actions go under the machine in a narrow page, so its name and where it is read whole. */}
      <ActionRow
        class={`${divider} justify-center px-(--space-inset) py-2 ${rowLarge}`}
        narrow="under"
        actions={
          <>
            <If when={status().action}>
              {(action) => <Button variant="ghost" icon={action().icon} label={action().label} accessibilityLabel={`${action().label} (${props.machine.name})`} onPress={() => act(props.machine)} />}
            </If>
            <If when={props.machine.kind !== "this" && !web}>
              <Button variant="ghost" label="Forget" accessibilityLabel={`Forget ${props.machine.name}`} onPress={() => void askForget(props.machine)} />
            </If>
          </>
        }
      >
        <View class="flex-row items-center gap-3">
          <Icon icon={kinds[props.machine.kind].icon} size={iconSize.control} class="text-muted-foreground" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="line-clamp-1 text-sm text-foreground">{props.machine.name}</Text>
            <View class="flex-row items-center gap-1.5">
              <View class={`size-1.5 rounded-full ${tones[status().tone]}`} />
              <Text class="line-clamp-1 shrink text-xs text-muted-foreground">{[status().status, props.machine.where].filter(Boolean).join(" · ")}</Text>
            </View>
          </View>
        </View>
      </ActionRow>
      <If when={props.delegation && delegable(props.machine) ? props.delegation : undefined}>
        {(delegation) => <DelegationRows machine={props.machine} delegation={delegation()} />}
      </If>
      <If when={props.delegation && props.machine.kind === "this"}>
        <View style={{ paddingLeft: iconSize.control + 12 }} class="pb-2 pr-(--space-inset)">
          <Text class="text-xs text-muted-foreground">{thisMachineNote}</Text>
          {/* Read by the machine that makes the checkout, so a paired machine's own setting is not shown here (a proposal). */}
          <SwitchRow
            label="Copy-on-write checkouts"
            detail="Saves disk on supported filesystems. Can be slower on large repositories."
            checked={props.delegation?.cloneCheckouts() ?? false}
            onChange={(on) => props.delegation?.setCloneCheckouts(on)}
          />
          <SwitchRow
            label="Remove clean checkouts automatically"
            detail="Clean isolated checkouts are removed when their session ends or the delegated task finishes. Dirty checkouts are kept for review."
            checked={props.delegation?.autoRemoveClean() ?? true}
            onChange={(on) => props.delegation?.setAutoRemoveClean(on)}
          />
          <WorktreesPanel />
        </View>
      </If>
    </>
  );
}

/** What of the delegation policy (`LocalHost.delegation`) a machine's rows read and change. */
type Delegation = Pick<Policy, "access" | "setAccess" | "cloneCheckouts" | "setCloneCheckouts" | "autoRemoveClean" | "setAutoRemoveClean">;

/** This machine has no switch: it is the user's own, so agents may always delegate here (`delegate_task` without an environment). */
const thisMachineNote = "Agents can always delegate here, never beyond the access of the session that asks.";

/** A Koi paired with this device; never this machine itself, nor one reached over plain SSH, which runs no Koi to hand a task to. */
const delegable = (machine: MachineEntry) => machine.kind === "koi" && !machine.state.unpaired;

/** Where a task delegation turns on starts: it asks before changes. */
const firstAccess: Access = "approval-required";
const accessOptions = accessLevels.map((id) => ({ id, label: accessLabels[id] }));

/** Under its machine, set in by the machine's icon: whether agents here may delegate to it, and how much a task may do
 * there. Off until turned on. */
function DelegationRows(props: { machine: MachineEntry; delegation: Delegation }) {
  const access = () => props.delegation.access(props.machine.id);
  return (
    <View style={{ paddingLeft: iconSize.control + 12 }}>
      <SwitchRow
        label="Let agents delegate to this machine"
        accessibilityLabel={`Let agents delegate to ${props.machine.name}`}
        checked={access() !== undefined}
        onChange={(on) => props.delegation.setAccess(props.machine.id, on ? firstAccess : undefined)}
      />
      <If when={access()}>
        {(cap) => (
          <MenuRow
            label="Access limit"
            accessibilityLabel={`Access limit on ${props.machine.name}`}
            detail="The most a delegated task may do there. Never more than the delegating session itself."
            options={accessOptions}
            value={cap()}
            onChange={(next) => props.delegation.setAccess(props.machine.id, next)}
          />
        )}
      </If>
    </View>
  );
}

const tones: Record<Tone, string> = { up: "bg-up", warn: "bg-warn", destructive: "bg-destructive", faint: "bg-faint" };

type Shortcut = { label: string; keys: string[] };

const composerKeys = (swap: boolean): Shortcut[] => [
  { label: "Send", keys: [swap ? "mod+enter" : "enter"] },
  { label: "New line", keys: [swap ? "enter" : "shift+enter"] },
  ...(swap ? [] : [{ label: "Send, whichever key Send with names", keys: ["mod+enter"] }]),
  { label: "Stop the running turn", keys: ["escape"] },
  { label: "Focus the composer", keys: keysOf("koi::FocusComposer") },
  { label: "Previous and next prompt", keys: ["up", "down"] },
  { label: "Previous and next message", keys: [...keysOf("koi::PreviousMessage"), ...keysOf("koi::NextMessage")] },
];

const Keys = (props: { keys: string[] }) => (
  <View class="flex-row gap-1">
    <Each of={props.keys}>
      {(key) => (
        <View class="min-w-6 items-center rounded-md border-(length:--hairline) border-border bg-muted px-1.5 py-0.5">
          <Text class="font-mono text-xs text-foreground">{keymap.label(key())}</Text>
        </View>
      )}
    </Each>
  </View>
);

function ShortcutList(props: { title: string; detail?: string; action?: JSX.Element; list: Shortcut[] }) {
  return (
    <Section title={props.title} detail={props.detail} action={props.action}>
      <Each of={props.list}>
        {(each) => (
          <Row dense label={each().label}>
            <Keys keys={each().keys} />
          </Row>
        )}
      </Each>
    </Section>
  );
}

/** Opens the keymap file in the system's editor for it. */
async function editKeymap(path: string) {
  await keymapFileToEdit(path)
    .then((file) => LocalFiles.open(file))
    .catch((error) => notify(`Couldn't open keymap.json: ${messageOf(error)}`, { tone: "error" }));
}

export function Shortcuts() {
  return (
    <>
      <ShortcutList
        title="App"
        detail={keymapFile && (keymapError() ? `keymap.json was not used: ${keymapError()}` : "keymap.json rebinds them the next time Koi opens.")}
        action={<If when={keymapFile}>{(path) => <Button variant="ghost" label="Edit keymap…" onPress={() => void editKeymap(path())} />}</If>}
        list={shortcuts()}
      />
      <ShortcutList title="Composer" list={composerKeys(sendKey() === "mod+enter")} />
    </>
  );
}

function fmtBytes(n?: number) {
  if (!n || n < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

type WorktreeRow = { path: string; branch: string; repository: string; ownerSession?: string; state: string; summary?: string; note?: string; sizeBytes?: number };

function WorktreesPanel() {
  const host = local as (typeof local & { worktrees?: { list(): Promise<WorktreeRow[]>; remove(path: string, opts?: { discard?: boolean }): Promise<{ removed: boolean; reason?: string }> } }) | undefined;
  const api = host?.worktrees;
  if (!api) return null;
  const q = resource(() => host?.id, async () => api.list());
  const rows = () => (q() ?? []) as WorktreeRow[];
  return (
    <Section title="Isolated checkouts" detail="Worktree checkouts created for delegated tasks. Clean ones can be removed automatically; dirty ones are kept for review.">
      <If when={!q.loading && rows().length === 0}>
        <Row label="No isolated checkouts" detail="Checkouts created with isolation: worktree will appear here." />
      </If>
      <Each of={rows()}>
        {(item) => (
          <ActionRow
            class={`${divider} px-(--space-inset) py-2`}
            actions={
              <Button
                variant="ghost"
                label="Remove"
                accessibilityLabel={`Remove checkout ${item().branch}`}
                onPress={async () => {
                  const dirty = item().state === "dirty" || item().state === "kept";
                  const msg = dirty ? `This checkout has ${item().summary ?? "changes"}. Remove it anyway?` : `Remove clean checkout ${item().path}?`;
                  if (!(await confirm("Remove isolated checkout", "Remove", msg, dirty))) return;
                  const res = await api.remove(item().path, { discard: dirty });
                  if (!res?.removed) notify(res?.reason ?? "Could not remove checkout", { tone: "error" });
                  void q.refetch();
                }}
              />
            }
          >
            <View class="gap-0.5">
              <Text class="line-clamp-1 text-sm text-foreground">{item().branch}</Text>
              <Text class="line-clamp-2 text-xs text-muted-foreground">{[item().state, item().summary, item().note, fmtBytes(item().sizeBytes), item().path].filter(Boolean).join(" · ")}</Text>
              <Text class="line-clamp-1 text-xs text-muted-foreground">{item().ownerSession ? `Owner session: ${item().ownerSession}` : "No owner session recorded"}</Text>
            </View>
          </ActionRow>
        )}
      </Each>
      <View class="px-(--space-inset) py-2">
        <Button variant="ghost" label="Refresh" onPress={() => void q.refetch()} />
      </View>
    </Section>
  );
}

export function About() {
  const info = appInfo();
  const version = [info.version ?? "dev", info.build ? `(${info.build})` : "", info.development ? "· development" : ""].filter(Boolean).join(" ");
  return (
    <Section title="Koi">
      <Row label="Version" detail={version} />
      <Row label="Platform" detail={deviceName} />
      <If when={local}>{(host) => <Row label="This machine" detail={host().name} />}</If>
    </Section>
  );
}
