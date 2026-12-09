// Prompts queued while the agent works; the host keeps the queue (src/host/index.ts), so every device shows it.
import { signal, Text, View } from "nsh";
import { Button as Pressable } from "nsh/base";
import { Icon } from "../ui/glyph";
import type { Host, QueuedPrompt } from "../host";
import { Input } from "../ui/input";
import { Surface } from "../ui/material";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, small } from "../ui/scale";
import { messageOf } from "../lib/errors";
import { Button, IconButton } from "../ui/button";
import { focusRing, hover, press } from "../ui/states";
import { interruptLabel } from "./interrupt";
import * as icon from "../ui/icon";

const shownRows = 3;

type Action = "send" | "interrupt" | "edit" | "up" | "down" | "remove";

const sendLabel = (busy: boolean) => (busy ? "Send now" : "Send");

function Row(props: { prompt: QueuedPrompt; index: number; count: number; busy: boolean; interruptible: boolean; onAction: (action: Action) => void; onEdit: (text: string) => void }) {
  const editing = signal<string>();
  // A prompt with attachments waits for a turn of its own.
  const sendable = () => !(props.busy && props.prompt.images);
  // Sending at once only means something while the agent works, and a harness that can be interrupted offers it.
  const interrupts = () => props.busy && props.interruptible;
  const items = (): MenuAction<Action>[] => [
    ...(sendable() ? [{ id: "send" as const, label: sendLabel(props.busy), icon: icon.send }] : []),
    ...(interrupts() ? [{ id: "interrupt" as const, label: interruptLabel, icon: icon.interrupt }] : []),
    { id: "edit", label: "Edit", icon: icon.edit },
    ...(props.index > 0 ? [{ id: "up" as const, label: "Move up", separated: true }] : []),
    ...(props.index < props.count - 1 ? [{ id: "down" as const, label: "Move down", separated: props.index === 0 }] : []),
    { id: "remove", label: "Remove", icon: icon.close, destructive: true, separated: true },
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
          <Icon icon={icon.waiting} size={iconSize.inline} class="text-faint" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="line-clamp-2 text-sm text-foreground/80">{props.prompt.text || "Image"}</Text>
            <If when={props.prompt.images || props.prompt.note}>
              <View class="flex-row items-center gap-1">
                <If when={props.prompt.images}>
                  <Icon icon={icon.attach} size={iconSize.mark} class="text-faint" />
                  <Text class="text-xs text-muted-foreground">{props.prompt.images === 1 ? "1 attachment" : `${props.prompt.images} attachments`}</Text>
                </If>
                <If when={props.prompt.note}>{(note) => <Text class="shrink text-xs text-muted-foreground">{note()}</Text>}</If>
              </View>
            </If>
          </View>
          <If when={sendable()}>
            <Pressable
              onPress={() => props.onAction("send")}
              accessibilityLabel={`${sendLabel(props.busy)}: ${props.prompt.text}`}
              class={`${small} flex-row items-center gap-1 rounded-(--radius-control) px-2 ${press.give} ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
            >
              <Icon icon={icon.send} size={iconSize.inline} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground">{sendLabel(props.busy)}</Text>
            </Pressable>
          </If>
          <If when={interrupts()}>
            <IconButton kind="chip" icon={icon.interrupt} label={`${interruptLabel}: ${props.prompt.text}`} onPress={() => props.onAction("interrupt")} />
          </If>
          <IconButton kind="chip" icon={icon.edit} label="Edit queued prompt" onPress={() => editing.set(props.prompt.text)} />
          <IconButton kind="chip" icon={icon.close} label="Remove queued prompt" onPress={() => props.onAction("remove")} />
        </View>
      </ContextMenu>
    </If>
  );
}

export function QueueBar(props: { host: Host; session: string; busy: boolean; interruptible: boolean; onError: (message: string) => void }) {
  const queue = () => props.host.sessions().find((session) => session.id === props.session)?.queue ?? [];
  const all = signal(false);
  const rows = () => (all() || queue().length <= shownRows ? queue() : queue().slice(0, shownRows - 1));
  const run = (call: Promise<void>) => void call.catch((error: unknown) => props.onError(messageOf(error)));
  const act = (prompt: QueuedPrompt, index: number) => (action: Action) => {
    if (action === "send") run(props.host.unqueue(props.session, prompt.id, true));
    else if (action === "interrupt") run(props.host.interrupt(props.session, prompt.id));
    else if (action === "remove") run(props.host.unqueue(props.session, prompt.id));
    else if (action === "up" || action === "down") run(props.host.moveQueued(props.session, prompt.id, index + (action === "up" ? -1 : 1)));
  };
  return (
    <If when={queue().length}>
      <Surface kind="bar" accessibilityLabel="Queue" accessibilityLiveRegion="polite" class="mx-1 rounded-(--radius) py-1">
        <View class="flex-row items-center gap-2 px-3 py-0.5">
          <Text class="text-xs font-medium text-muted-foreground">{queue().length === 1 ? "1 queued" : `${queue().length} queued`}</Text>
          <Text class="shrink text-xs text-faint">{props.busy ? "· sends when the agent finishes" : "· waiting to send"}</Text>
        </View>
        <Each of={rows()} key={(prompt) => prompt.id}>
          {(prompt, index) => (
            <Row
              prompt={prompt()}
              index={index()}
              count={queue().length}
              busy={props.busy}
              interruptible={props.interruptible}
              onAction={act(prompt(), index())}
              onEdit={(text) => run(props.host.editQueued(props.session, prompt().id, text))}
            />
          )}
        </Each>
        <If when={rows().length < queue().length}>
          <Pressable
            onPress={() => all.set(true)}
            accessibilityLabel={`Show ${queue().length - rows().length} more queued`}
            class={`${small} flex-row items-center gap-1 self-start rounded-(--radius-control) px-3 ${press.give} ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
          >
            <Icon icon={icon.chevronDown} size={iconSize.mark} class="text-faint" />
            <Text class="text-xs text-muted-foreground">{queue().length - rows().length} more</Text>
          </Pressable>
        </If>
      </Surface>
    </If>
  );
}
