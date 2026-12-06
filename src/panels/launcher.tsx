import { keymap, Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "../ui/glyph";
import { hardwareKeyboard } from "../lib/input";
import { Input } from "../ui/input";
import { controlHeight, iconSize } from "../ui/scale";
import type { PanelKind, Tile, Where } from "./kind";
import type { Panel } from "./kinds";
import { keys } from "../app/keys";
import { focusRing, hover, press } from "../ui/states";
import { Shortcut } from "../ui/shortcut";
import { ownWidths } from "../ui/space";

/** Space: the launcher's own width (not the window's: it sits in a dock or a pane) from which its tiles form a grid of
 * two, then three, columns. */
const gridWidth = { two: ownWidths.launcherTwo, three: ownWidths.launcherThree };

export type Offer = Pick<PanelKind<Panel>, "kind" | "name" | "icon" | "tile" | "suggest">;

export function Launcher(props: Where & { offers: readonly Offer[]; onOpen: (panel: Panel) => void }) {
  const width = signal(0);
  const columns = () => (width() < gridWidth.two ? 1 : width() < gridWidth.three ? 2 : 3);
  const tiles = () => props.offers.flatMap((offer) => (offer.tile && (offer.tile.offered?.(props) ?? true) ? [{ ...offer, tile: offer.tile }] : []));
  const sections = () => props.offers.flatMap((offer) => offer.suggest?.(props) ?? []).filter((section) => section.rows.length);

  const asking = signal<{ icon: string; tile: Tile<Panel> }>();
  const typed = signal("");
  let field: { focus(): void } | undefined;
  const choose = (icon: string, tile: Tile<Panel>) => {
    if (!tile.ask) return props.onOpen(tile.panel(props, ""));
    asking.set({ icon, tile });
    queueMicrotask(() => field?.focus());
  };
  const submit = () => {
    const tile = asking()?.tile;
    const text = typed().trim();
    if (!tile || !text) return;
    props.onOpen(tile.panel(props, text));
    typed.set("");
    asking.set(undefined);
  };

  // The arrows move between the tiles and rows, in reading order; Up and Down a row of the grid at a time.
  const stops: (ViewRef | undefined)[] = [];
  let focused = -1;
  const step = (key: string) => {
    const across = columns();
    const by: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across };
    const move = by[key];
    if (!move || focused < 0) return;
    const count = stops.filter(Boolean).length;
    stops[Math.max(0, Math.min(count - 1, focused + move))]?.focus();
  };
  const stop = (index: number) => ({
    ref: (node: ViewRef) => (stops[index] = node),
    onFocusIn: () => (focused = index),
    onFocusOut: () => focused === index && (focused = -1),
  });
  const rowAt = (section: number, index: number) => tiles().length + sections().slice(0, section).reduce((sum, each) => sum + each.rows.length, 0) + index;
  // Touch screens have no keys to show.
  // A keystroke means something only with a keyboard at hand: a phone's keyboard or a desktop's, not a finger's alone.
  const shortcut = (tile: Tile<Panel>) => (tile.shortcut && hardwareKeyboard() ? keymap.label(keys[tile.shortcut]) : undefined);

  return (
    <Scroll accessibilityLabel="Launcher" class="flex-1 bg-background" contentClass="gap-5 p-4">
      <View onLayout={({ bounds }) => width.set(bounds.size.width)} onKeyDown={(event) => step(event.key)} class="gap-5">
        <View class="flex-row flex-wrap gap-2">
          <Each of={tiles()} key={(offer) => offer.kind}>
            {(offer, index) => {
              const place = () => stop(index());
              return (
                <View
                  onFocusIn={() => place().onFocusIn()}
                  onFocusOut={() => place().onFocusOut()}
                  style={columns() === 1 ? { width: "100%" } : { width: `${100 / columns() - 2}%`, flexGrow: 1 }}
                >
                  <Button
                    ref={(node) => place().ref(node)}
                    accessibilityLabel={offer().name}
                    accessibilityHint={offer().tile.hint(props)}
                    onPress={() => choose(offer().icon, offer().tile)}
                    class={`flex-1 rounded-(--radius) border-(length:--hairline) border-border bg-card ${hover("hover:bg-hover")} ${press.fill()} ${focusRing} ${columns() === 1 ? `${controlHeight} flex-row items-center gap-3 px-3 py-2` : "gap-2 p-3"}`}
                  >
                    <View class="flex-row items-center gap-2">
                      <View class="size-7 items-center justify-center rounded-(--radius-control) bg-muted">
                        <Icon icon={offer().icon} size={iconSize.control} class="text-foreground" />
                      </View>
                      <If when={columns() > 1}>
                        <View class="flex-1" />
                        <If when={shortcut(offer().tile)}>{(label) => <Shortcut label={label()} />}</If>
                      </If>
                    </View>
                    <View class={columns() === 1 ? "flex-1 gap-0.5" : "gap-0.5"}>
                      <Text class="text-sm font-medium text-foreground">{offer().name}</Text>
                      <Text class="line-clamp-2 text-xs text-muted-foreground">{offer().tile.hint(props)}</Text>
                    </View>
                    <If when={columns() === 1 ? shortcut(offer().tile) : undefined}>{(label) => <Shortcut label={label()} />}</If>
                  </Button>
                </View>
              );
            }}
          </Each>
        </View>

        <If when={asking()}>
          {(shown) => (
            <View class="flex-row items-center gap-2">
              <Icon icon={shown().icon} size={iconSize.control} class="text-muted-foreground" />
              <Input
                ref={(node) => (field = node)}
                value={typed()}
                onChange={({ value }) => typed.set(value)}
                onSubmit={submit}
                onBlur={() => !typed().trim() && asking.set(undefined)}
                placeholder={shown().tile.ask?.placeholder}
                accessibilityLabel={shown().tile.ask?.label}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={shown().tile.ask?.keyboard ?? "default"}
                returnKeyType="go"
                class="flex-1"
              />
            </View>
          )}
        </If>

        <Each of={sections()} key={(section) => section.title}>
          {(section, at) => (
            <Section title={section().title}>
              <Each of={section().rows} key={(row) => row.id}>
                {(row, index) => {
                  const place = () => stop(rowAt(at(), index()));
                  return (
                    <Row
                      ref={(node) => place().ref(node)}
                      onFocusIn={() => place().onFocusIn()}
                      onFocusOut={() => place().onFocusOut()}
                      icon={row().icon}
                      title={row().title}
                      detail={row().detail}
                      onPress={() => props.onOpen(row().panel)}
                    />
                  );
                }}
              </Each>
            </Section>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

const Section = (props: { title: string; children: JSX.Element }) => (
  <View class="gap-1">
    <Text class="px-1 text-xs font-medium text-muted-foreground">{props.title}</Text>
    {props.children}
  </View>
);

function Row(props: { ref: (node: ViewRef) => void; onFocusIn: () => void; onFocusOut: () => void; icon: string; title: string; detail?: string; onPress: () => void }) {
  return (
    <View onFocusIn={props.onFocusIn} onFocusOut={props.onFocusOut}>
      <Button
        ref={props.ref}
        accessibilityLabel={props.detail ? `${props.title}, ${props.detail}` : props.title}
        onPress={props.onPress}
        class={`${controlHeight} flex-row items-center gap-2 rounded-(--radius-control) px-2 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
      >
        <Icon icon={props.icon} size={iconSize.inline} class="text-muted-foreground" />
        <Text class="line-clamp-1 shrink text-sm text-foreground">{props.title}</Text>
        <If when={props.detail}>{(detail) => <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground">{detail()}</Text>}</If>
      </Button>
    </View>
  );
}
