// The prompts queued while the agent works, over the composer, as T3 Code's
// queued runs and opencode's queue: each goes as a turn of its own once the
// running one ends, in order. The host keeps the queue (src/host/index.ts), so
// it goes on with this device gone, and every device shows the same rows. A row
// sends now (into the running turn, or as a turn when none runs), opens to edit
// its words in place, or goes; its menu (right-click on the desktops, a long
// press on touch screens) also moves it up or down. After a stopped or failed
// turn the queue waits, and says so, until the user sends one.
import { signal, Text, View } from "nsh";
import { Button as Pressable } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowUp, ChevronDown, Clock, Images, Pencil, X } from "nsh-icon-lucide";
import type { Host, QueuedPrompt } from "../host";
import { focusRing } from "../ui/focus-ring";
import { IconButton } from "../ui/icon-button";
import { Input } from "../ui/input";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, small } from "../ui/scale";
import { Button } from "../ui/button";

/** How many rows show before "N more". */
const shownRows = 3;

type Action = "send" | "edit" | "up" | "down" | "remove";

/** What a queued prompt's Send does: steers the running turn, or starts one. */
export const sendLabel = (busy: boolean) => (busy ? "Send now" : "Send");

function Row(props: { prompt: QueuedPrompt; index: number; count: number; busy: boolean; onAction: (action: Action) => void; onEdit: (text: string) => void }) {
  const editing = signal<string>();
  /** A prompt with images cannot join a running turn: it waits for its own. */
  const sendable = () => !(props.busy && props.prompt.images);
  const items = (): MenuAction<Action>[] => [
    ...(sendable() ? [{ id: "send" as const, label: sendLabel(props.busy), icon: ArrowUp }] : []),
    { id: "edit", label: "Edit", icon: Pencil },
    ...(props.index > 0 ? [{ id: "up" as const, label: "Move up", separated: true }] : []),
    ...(props.index < props.count - 1 ? [{ id: "down" as const, label: "Move down", separated: props.index === 0 }] : []),
    { id: "remove", label: "Remove", icon: X, destructive: true, separated: true },
  ];
  const save = () => {
    const text = editing()?.trim();
    if (text) props.onEdit(text);
    editing.set(undefined);
  };
  return (
    <If
      when={editing() === undefined}
      else={
        <View class="flex-row items-center gap-1.5 px-1 py-1">
          <Input
            value={editing() ?? ""}
            onChange={({ value }) => editing.set(value)}
            onSubmit={save}
            autoFocus
            returnKeyType="done"
            accessibilityLabel="Queued prompt"
            class="min-w-0 flex-1"
          />
          <Button label="Save" variant="primary" onPress={save} />
          <Button label="Cancel" variant="ghost" onPress={() => editing.set(undefined)} />
        </View>
      }
    >
      <ContextMenu items={items()} onSelect={(action) => (action === "edit" ? editing.set(props.prompt.text) : props.onAction(action))}>
        <View accessibilityLabel={`Queued: ${props.prompt.text}`} class="flex-row items-center gap-2 py-1 pr-1 pl-3">
          <Icon icon={Clock} size={iconSize.small} class="text-faint" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="line-clamp-2 text-sm text-foreground/80">{props.prompt.text || "Image"}</Text>
            <If when={props.prompt.images || props.prompt.note}>
              <View class="flex-row items-center gap-1">
                <If when={props.prompt.images}>
                  <Icon icon={Images} size={iconSize.tiny} class="text-faint" />
                  <Text class="text-xs text-muted-foreground">{props.prompt.images === 1 ? "1 image" : `${props.prompt.images} images`}</Text>
                </If>
                <If when={props.prompt.note}>{(note) => <Text class="shrink text-xs text-muted-foreground">{note()}</Text>}</If>
              </View>
            </If>
          </View>
          <If when={sendable()}>
            <Pressable
              onPress={() => props.onAction("send")}
              accessibilityLabel={`${sendLabel(props.busy)}: ${props.prompt.text}`}
              class={`${small} flex-row items-center gap-1 rounded-(--radius-control) px-2 hover:bg-hover active:bg-selected ${focusRing}`}
            >
              <Icon icon={ArrowUp} size={iconSize.small} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground">{sendLabel(props.busy)}</Text>
            </Pressable>
          </If>
          <IconButton small icon={Pencil} label="Edit queued prompt" onPress={() => editing.set(props.prompt.text)} />
          <IconButton small icon={X} label="Remove queued prompt" onPress={() => props.onAction("remove")} />
        </View>
      </ContextMenu>
    </If>
  );
}

/** The session's queue over the composer; nothing while it is empty. `onError` hears why an action failed. */
export function QueueBar(props: { host: Host; session: string; busy: boolean; onError: (message: string) => void }) {
  const queue = () => props.host.sessions().find((session) => session.id === props.session)?.queue ?? [];
  const all = signal(false);
  const rows = () => (all() || queue().length <= shownRows ? queue() : queue().slice(0, shownRows - 1));
  const run = (call: Promise<void>) => void call.catch((error: unknown) => props.onError(error instanceof Error ? error.message : String(error)));
  const act = (prompt: QueuedPrompt, index: number) => (action: Action) => {
    if (action === "send") run(props.host.unqueue(props.session, prompt.id, true));
    else if (action === "remove") run(props.host.unqueue(props.session, prompt.id));
    else if (action === "up" || action === "down") run(props.host.moveQueued(props.session, prompt.id, index + (action === "up" ? -1 : 1)));
  };
  return (
    <If when={queue().length}>
      <View accessibilityLabel="Queue" accessibilityLiveRegion="polite" class="mx-1 mb-2 rounded-(--radius) border border-border bg-card py-1">
        <View class="flex-row items-center gap-2 px-3 py-0.5">
          <Text class="text-xs font-medium text-muted-foreground">{queue().length === 1 ? "1 queued" : `${queue().length} queued`}</Text>
          <Text class="shrink text-xs text-faint">{props.busy ? "· sends when the agent finishes" : "· waiting: the last turn did not finish"}</Text>
        </View>
        <Each of={rows()} key={(prompt) => prompt.id}>
          {(prompt, index) => (
            <Row
              prompt={prompt()}
              index={index()}
              count={queue().length}
              busy={props.busy}
              onAction={act(prompt(), index())}
              onEdit={(text) => run(props.host.editQueued(props.session, prompt().id, text))}
            />
          )}
        </Each>
        <If when={rows().length < queue().length}>
          <Pressable
            onPress={() => all.set(true)}
            accessibilityLabel={`Show ${queue().length - rows().length} more queued`}
            class={`${small} flex-row items-center gap-1 self-start rounded-(--radius-control) px-3 hover:bg-hover active:opacity-70 ${focusRing}`}
          >
            <Icon icon={ChevronDown} size={iconSize.tiny} class="text-faint" />
            <Text class="text-xs text-muted-foreground">{queue().length - rows().length} more</Text>
          </Pressable>
        </If>
      </View>
    </If>
  );
}
