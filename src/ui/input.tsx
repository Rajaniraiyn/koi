import { effect, type InputRef, keymap, signal, View } from "nsh";
import { type InputProps, Input as Base } from "nsh/base";
import { Icon } from "./glyph";
import { Search, X } from "nsh-icon-lucide";
import { IconButton } from "./button";
import { list } from "./row";
import { controlHeight, corners, iconSize } from "./scale";
import { type } from "./type";

export const Input = (props: InputProps) => (
  <Base
    {...props}
    class={`${controlHeight} rounded-(--radius-control) ${corners} border-(length:--hairline) border-input bg-field px-3 ${type.body} text-foreground placeholder:text-faint focus:border-ring ${props.class ?? ""}`}
  />
);

/** `autoFocus` takes the focus once shown: a field opened to be typed in. */
export function SearchField(props: { value: string; onChange: (value: string) => void; placeholder: string; onLeave?: () => void; autoFocus?: boolean; class?: string }) {
  let input: InputRef | undefined;
  const focused = signal(false);
  // Escape clears the field, then (empty) leaves it. A keymap binding, not `onKeyDown`: the key must beat the app's own Escape
  // (tried: the focused Input's key never bubbles to a row's `onKeyDown`, so the search stayed).
  effect(() => {
    if (!focused()) return;
    return keymap.bind(
      "escape",
      () => {
        if (props.value) return props.onChange("");
        input?.blur();
        props.onLeave?.();
      },
      { when: "always", overFocused: true },
    );
  });
  return (
    <View class={`${controlHeight} flex-row items-center ${list.columns} ${list.radius} pl-2 bg-hover ${props.class ?? ""}`}>
      <View class={list.mark}>
        <Icon icon={Search} size={iconSize.inline} class="text-faint" />
      </View>
      <Base
        ref={(ref) => (input = ref)}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        placeholder={props.placeholder}
        accessibilityLabel={props.placeholder}
        autoFocus={props.autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        class={`h-full flex-1 bg-transparent ${type.body} text-sidebar-foreground placeholder:text-faint`}
      />
      <View class="pr-1">
        <If when={props.value}>
          <IconButton kind="chip" icon={X} label="Clear search" onPress={() => props.onChange("")} />
        </If>
      </View>
    </View>
  );
}
