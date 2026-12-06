// The list the composer shows after `/` and `@`, as T3 Code's and opencode's
// command menus: a row per command, skill, subagent or file, its icon, its
// name with the typed characters in the foreground, and after it what it is
// (a command's description and its arguments, a file's folder), muted. The
// keyboard stays in the text: Up and Down move the highlighted row, Return or
// Tab takes it, Escape closes the list; a press takes a row too. On desktops
// it floats at the caret (the editor's bubble menu), on touch screens it sits
// in the card over the text, above the keyboard.
import { Scroll, Text, View } from "nsh";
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

export function SuggestionList(props: { items: Suggestion[]; highlighted: number; onChoose: (index: number) => void; label: string; floating: boolean }) {
  return (
    <View
      accessibilityLabel={props.label}
      class={props.floating ? "w-96 max-w-full rounded-(--radius-pane) border border-border bg-popover p-1 shadow-lg" : "border-b border-border p-1"}
    >
      <Scroll class="max-h-72" keyboardShouldPersistTaps="always">
        <Each of={props.items} key={(item) => item.id}>
          {(item, index) => (
            <Button
              accessibilityLabel={`${kinds[item().kind]} ${item().label}`}
              selected={index() === props.highlighted}
              onPress={() => props.onChoose(index())}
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
