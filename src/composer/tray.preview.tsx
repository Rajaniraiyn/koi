// Test-only app: the composer's tray beside the other surfaces a message can take, with made-up content. A wide composer
// floats over a transcript (a row of its history and a banner over it) and a narrow one sits in the page's flow; both
// carry 0 to 3 cards, a long notice or a short one. Two short rooms (each a `Region` under 480 points tall) stack theirs
// as a deck: one wide (the tab), one narrow (the wrap). Waiting puts a waiting notice in, which stands in front of a deck.
// Toast shows a toast for comparison.
import "../app/theme";
import { keymap, mount, signal, Text, View } from "nsh";
import { inputListeners } from "../lib/input";
import { Region } from "../ui/space";
import { eachAgent } from "../host/agents";
import { Button, IconButton } from "../ui/button";
import { Icon } from "../ui/glyph";
import { iconSize } from "../ui/scale";
import { type } from "../ui/type";
import { notify, Toasts } from "../ui/toast";
import * as icon from "../ui/icon";
import { Composer } from "./composer";
import { catalogOf, type ModelCatalog } from "./models";
import { TrayCard, TrayNotice } from "./tray";

const catalog: ModelCatalog = { ...eachAgent(() => []), "claude-code": catalogOf([{ id: "sonnet", label: "Sonnet 5.5", isDefault: true }]) };

const cards = signal(1);
const long = signal(false);
const waiting = signal(false);
// A key brings the waiting notice in and out without a press, which would stack a fanned deck.
keymap.bind("alt+w", () => waiting.update((on) => !on));
const pressed = signal("none");
/** Which columns show: both, or one at a time for a small window. */
const shown = signal<"Both" | "Wide" | "Narrow" | "Short">("Both");
const nextShown = { Both: "Wide", Wide: "Narrow", Narrow: "Short", Short: "Both" } as const;

const stale = () =>
  long()
    ? "The prompt cache expired 9 hours ago, and this conversation holds 226k tokens. Compact before continuing? Compacting summarizes the earlier turns so the next prompt sends far less."
    : "The prompt cache expired 9 hours ago. Compact first?";

/** The cards, top to bottom as a session stacks them: the plan, a queued prompt, the stale cache. */
function Cards(props: { name: string }) {
  return (
    <>
      <If when={cards() >= 3}>
        <TrayCard label={`${props.name} plan`}>
          <View class="min-h-(--control-sm) m-1 mr-1.5 flex-row items-center gap-2 px-2.5">
            <Icon icon={icon.plan} size={iconSize.inline} class="text-muted-foreground" />
            <Text class="text-xs font-medium text-foreground tabular-nums">1 of 3</Text>
            <Text class="line-clamp-1 shrink text-xs text-muted-foreground">Fixing the bug</Text>
          </View>
        </TrayCard>
      </If>
      <If when={cards() >= 2}>
        <TrayCard label={`${props.name} queue`}>
          <View class="flex-row items-center gap-2 p-1.5 pl-3.5">
            <Icon icon={icon.waiting} size={iconSize.inline} class="text-faint" />
            <Text class={`line-clamp-2 min-w-0 flex-1 ${type.meta} text-foreground/80`}>run the tests again</Text>
            <IconButton kind="chip" icon={icon.close} label={`${props.name} remove queued`} onPress={() => pressed.set(`${props.name} remove`)} />
          </View>
        </TrayCard>
      </If>
      <If when={waiting()}>
        <TrayNotice notice={{ text: "Reconnecting to the desk…", tone: "waiting" }} />
      </If>
      <If when={cards() >= 1}>
        <TrayNotice notice={{ text: stale(), actions: [{ label: "Compact", onPress: () => pressed.set(`${props.name} compact`) }, { label: "Not now", onPress: () => cards.set(0) }] }} />
      </If>
    </>
  );
}

function Column(props: { name: string; width: number; floating: boolean; short?: boolean }) {
  const draft = signal("");
  return (
    <View class={`${props.short ? "h-64" : "h-80"} overflow-hidden rounded-(--radius-pane) border-(length:--hairline) border-border bg-background`} style={{ width: props.width }}>
      {/* A banner: the session's state, over everything in it. */}
      <View class="flex-row items-center gap-2 border-b-(length:--hairline) border-border bg-muted px-3 py-1.5">
        <Icon icon={icon.waiting} size={iconSize.inline} class="text-muted-foreground" />
        <Text class="text-xs text-muted-foreground">Mirrored from the desk</Text>
      </View>
      <View class="flex-1 gap-3 p-4">
        {/* A row of the transcript: history. */}
        <Text class="text-sm text-foreground">Everything is committed and nothing is pushed. After the restart, open a new session and ask me to check the process list.</Text>
        <Text class="text-xs text-muted-foreground">463.2k tokens · $0.28 · 22s</Text>
      </View>
      {/* Floating over the transcript, as a session's dock; in the flow under it, as a draft's. */}
      <View accessibilityLabel={`${props.name} composer`} class={props.floating ? "absolute inset-x-3 bottom-3" : "mx-3 mb-3"}>
        <Composer
          draft={draft()}
          onDraft={draft.set}
          onSend={() => draft.set("")}
          busy={false}
          model={{ catalog, agent: "claude-code", model: undefined, onChange: () => {} }}
          docked={props.floating}
          tray={<Cards name={props.name} />}
        />
      </View>
    </View>
  );
}

mount(() => (
  <View class="flex-1 gap-3 bg-background p-3" {...inputListeners}>
    <View class="flex-row flex-wrap gap-2">
      <Button label={`Cards ${cards()}`} onPress={() => cards.set((cards() + 1) % 4)} />
      <Button label={long() ? "Long notice" : "Short notice"} onPress={() => long.update((on) => !on)} />
      <Button label={waiting() ? "Waiting on" : "Waiting off"} onPress={() => waiting.update((on) => !on)} />
      <Button label="Toast" onPress={() => notify("Link copied")} />
      <Button label={`Show ${shown()}`} onPress={() => shown.set(nextShown[shown()])} />
    </View>
    <Text class="text-sm text-muted-foreground">{`pressed: ${pressed()}`}</Text>
    <View class="flex-row flex-wrap items-start gap-4">
      <If when={shown() === "Both" || shown() === "Wide"}>
        <Column name="Wide" width={700} floating />
      </If>
      <If when={shown() === "Both" || shown() === "Narrow"}>
        <Column name="Narrow" width={340} floating={false} />
      </If>
      <If when={shown() === "Both" || shown() === "Short"}>
        {/* Short rooms: a phone on its side, a short window. */}
        <Region>
          <Column name="Short" width={560} floating short />
        </Region>
        <Region>
          <Column name="Short narrow" width={340} floating short />
        </Region>
      </If>
    </View>
    <Toasts />
  </View>
));
