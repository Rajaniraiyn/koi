// The `/` and `@` list: a row per command, skill, subagent or file, then a quiet note. Floating it is a popover at the caret; narrow, part of the card.
import { effect, Scroll, Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../ui/glyph";
import type { SlashCommand } from "../host";
import { Surface } from "../ui/material";
import { iconSize, row } from "../ui/scale";
import { hover, press, rowFocusRing } from "../ui/states";
import * as icon from "../ui/icon";
import { type } from "../ui/type";

/** A row; `labelIndices` and `detailIndices` are the matched characters (UTF-16 offsets). */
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

const icons: Record<Suggestion["kind"], string> = { file: icon.file, agent: icon.agent, skill: icon.skill, command: icon.slashCommand, builtin: icon.terminal };
const kinds: Record<Suggestion["kind"], string> = { file: "File", agent: "Subagent", skill: "Skill", command: "Command", builtin: "Command" };

export function SuggestionList(props: { items: Suggestion[]; note?: string; highlighted: number; onChoose: (index: number) => void; label: string; floating: boolean }) {
  // `reveal` scrolls the list by just enough to show the highlighted row (docs/types: ViewRef.reveal, `nearest`).
  const rows: ViewRef[] = [];
  effect(() => rows[props.highlighted]?.reveal({ vertical: "nearest", animated: false }));
  const content = (
    <>
      <Scroll class="max-h-72" keyboardShouldPersistTaps="always">
        <Each of={props.items} key={(item) => item.id}>
          {(item, index) => (
            <Button
              accessibilityLabel={`${kinds[item().kind]} ${item().label}`}
              selected={index() === props.highlighted}
              onPress={() => props.onChoose(index())}
              ref={(node) => (rows[index()] = node)}
              class={`${row} flex-row items-center gap-2 rounded-(--radius-control) px-2 py-1 ${hover("hover:bg-hover")} ${press.fill()} selected:bg-selected ${rowFocusRing}`}
            >
              <Icon icon={icons[item().kind]} size={iconSize.inline} class="text-muted-foreground" />
              <Highlighted text={item().label} indices={item().labelIndices} class={`shrink-0 ${type.body} text-foreground`} />
              <If when={item().hint}>{(hint) => <Text class={`shrink-0 font-mono ${type.meta} text-faint`}>{hint()}</Text>}</If>
              <If when={item().detail}>
                {(detail) => <Highlighted text={detail()} indices={item().detailIndices} class={`line-clamp-1 flex-1 ${type.meta} text-muted-foreground`} />}
              </If>
            </Button>
          )}
        </Each>
      </Scroll>
      <If when={props.note}>
        {(note) => (
          <Text accessibilityLiveRegion="polite" class={`line-clamp-2 px-2 py-1.5 ${type.meta} text-muted-foreground`}>
            {note()}
          </Text>
        )}
      </If>
    </>
  );
  // Floating, a popover of its own; narrow, a band of the composer's card.
  return props.floating ? (
    <Surface kind="popover" accessibilityLabel={props.label} class="rounded-(--radius) p-1">
      {content}
    </Surface>
  ) : (
    <View accessibilityLabel={props.label} class="border-b-(length:--hairline) border-border p-1">
      {content}
    </View>
  );
}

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

function runsOf(text: string, indices: readonly number[]) {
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
