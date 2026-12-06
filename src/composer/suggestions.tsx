// The list the composer shows after `/` and `@`, as T3 Code's and opencode's
// command menus: a row per command, skill, subagent or file, its icon, its
// name with the typed characters in the foreground, and after it what it is
// (a command's description and its arguments, a file's folder), muted; under
// the rows, or alone, a quiet note (still searching, nothing matched, why
// nothing could). The keyboard stays in the text: Up and Down move the
// highlighted row, kept in view, Return or Tab takes it, Escape closes the
// list; a press takes a row too. Floating, it is a popover at the caret; in
// the composer's card (narrow, touch), a part of the card.
import { effect, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "nsh-icon";
import { Bot, FileText, SquareSlash, Sparkles, SquareTerminal } from "nsh-icon-lucide";
import type { SlashCommand } from "../host";
import { focusRing } from "../ui/focus-ring";
import { iconSize } from "../ui/scale";

/** A row: what it shows, the characters of `label` and `detail` the query matched (UTF-16 offsets). */
export type Suggestion = {
  id: string;
  kind: "file" | SlashCommand["kind"];
  label: string;
  labelIndices?: number[];
  /** A file's folder, a command's description. */
  detail?: string;
  detailIndices?: number[];
  /** A command's arguments (`<file> [focus]`). */
  hint?: string;
};

const icons: Record<Suggestion["kind"], string> = { file: FileText, agent: Bot, skill: Sparkles, command: SquareSlash, builtin: SquareTerminal };
const kinds: Record<Suggestion["kind"], string> = { file: "File", agent: "Subagent", skill: "Skill", command: "Command", builtin: "Command" };

export function SuggestionList(props: { items: Suggestion[]; note?: string; highlighted: number; onChoose: (index: number) => void; label: string; floating: boolean }) {
  let scrollTo: ((y: number) => void) | undefined;
  /** Each row's top and height in the list, the list's height and where it is scrolled to: what keeps the highlighted row in view. */
  const rows: { y: number; height: number }[] = [];
  const view = signal({ height: 0, offset: 0 });
  effect(() => {
    const row = rows[props.highlighted];
    const { height, offset } = view();
    if (!row || !height) return;
    if (row.y < offset) scrollTo?.(row.y);
    else if (row.y + row.height > offset + height) scrollTo?.(row.y + row.height - height);
  });
  return (
    <View
      accessibilityLabel={props.label}
      class={props.floating ? "rounded-(--radius) border border-border bg-popover p-1 shadow-lg" : "border-b border-border p-1"}
    >
      <Scroll
        ref={(node) => (scrollTo = (y) => node.scrollTo({ y }))}
        class="max-h-72"
        keyboardShouldPersistTaps="always"
        onLayout={({ bounds }) => view.update((now) => ({ ...now, height: bounds.size.height }))}
        onScroll={({ offset }) => view.update((now) => ({ ...now, offset: offset.y }))}
      >
        <Each of={props.items} key={(item) => item.id}>
          {(item, index) => (
            <Button
              accessibilityLabel={`${kinds[item().kind]} ${item().label}`}
              selected={index() === props.highlighted}
              onPress={() => props.onChoose(index())}
              onLayout={({ bounds }) => (rows[index()] = { y: bounds.origin.y, height: bounds.size.height })}
              class={`min-h-8 flex-row items-center gap-2 rounded-(--radius-control) px-2 py-1 hover:bg-hover active:bg-selected selected:bg-selected ${focusRing}`}
            >
              <Icon icon={icons[item().kind]} size={iconSize.small} class="text-muted-foreground" />
              <Highlighted text={item().label} indices={item().labelIndices} class="shrink-0 text-sm text-foreground" />
              <If when={item().hint}>{(hint) => <Text class="shrink-0 font-mono text-xs text-faint">{hint()}</Text>}</If>
              <If when={item().detail}>
                {(detail) => <Highlighted text={detail()} indices={item().detailIndices} class="line-clamp-1 flex-1 text-xs text-muted-foreground" />}
              </If>
            </Button>
          )}
        </Each>
      </Scroll>
      <If when={props.note}>
        {(note) => (
          <Text accessibilityLiveRegion="polite" class="line-clamp-2 px-2 py-1.5 text-xs text-muted-foreground">
            {note()}
          </Text>
        )}
      </If>
    </View>
  );
}

/** `text` with the characters at `indices` stressed. */
function Highlighted(props: { text: string; indices?: number[]; class: string }) {
  const runs = () => runsOf(props.text, props.indices ?? []);
  return (
    <Text class={props.class}>
      <Each of={runs()} key="index">
        {(run) => <Text class={run().matched ? "font-semibold text-foreground" : undefined}>{run().text}</Text>}
      </Each>
    </Text>
  );
}

/** `text` cut into runs of matched and unmatched characters. */
export function runsOf(text: string, indices: readonly number[]) {
  const matched = new Set(indices);
  const runs: { text: string; matched: boolean }[] = [];
  for (let at = 0; at < text.length; at++) {
    const hit = matched.has(at);
    const last = runs.at(-1);
    if (last && last.matched === hit) last.text += text[at];
    else runs.push({ text: text[at], matched: hit });
  }
  return runs;
}
