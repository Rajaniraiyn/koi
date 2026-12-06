// Text fields. `Input`: the theme's look, its border in the ring color while it
// has the focus however it got it (a field shows where typing goes, as the
// composer's card does); the rest are the native input's props. `SearchField`:
// a filter on a list's geometry (`row.tsx`): a row tall, the search icon in the
// mark column so its text starts on the labels' line, a clear button once it
// holds something; Escape clears it, and empty hands the focus on (`onLeave`).
import { effect, type InputRef, keymap, signal, View } from "nsh";
import { type InputProps, Input as Base } from "nsh/base";
import { Icon } from "nsh-icon";
import { Search, X } from "nsh-icon-lucide";
import { IconButton } from "./button";
import { list } from "./row";
import { controlHeight, iconSize } from "./scale";

export const Input = (props: InputProps) => (
  <Base
    {...props}
    class={`${controlHeight} rounded-(--radius-control) border border-input bg-field px-3 text-sm text-foreground placeholder:text-faint focus:border-ring ${props.class ?? ""}`}
  />
);

export function SearchField(props: { value: string; onChange: (value: string) => void; placeholder: string; onLeave?: () => void; class?: string }) {
  let input: InputRef | undefined;
  const focused = signal(false);
  // While it has the focus, Escape clears it, then (empty) leaves it.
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
    <View class={`${list.height} flex-row items-center ${list.columns} ${list.radius} pl-2 bg-hover ${props.class ?? ""}`}>
      <View class={list.mark}>
        <Icon icon={Search} size={iconSize.small} class="text-faint" />
      </View>
      <Base
        ref={(ref) => (input = ref)}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        placeholder={props.placeholder}
        accessibilityLabel={props.placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        class="h-full flex-1 bg-transparent text-sm text-sidebar-foreground placeholder:text-faint"
      />
      <View class="pr-1">
        <If when={props.value}>
          <IconButton small icon={X} label="Clear search" onPress={() => props.onChange("")} />
        </If>
      </View>
    </View>
  );
}
