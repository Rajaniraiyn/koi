// A value from a list (a setting's options), on one surface decided as it opens by the surface rule (`ui/surface.ts`),
// as every Koi choice:
// - Anchored, it is nsh's `Select` where nsh draws its list as a popup (the desktop family: macOS's pop-up button over
//   the trigger, Windows' and Linux's drop-down, typeahead and search), and Koi's popover of the same rows elsewhere
//   (an iPad's trackpad, a tablet's finger), where nsh's own select is always a sheet whatever the room.
// - As a sheet (a hand on the glass in a compact width, or a long list in a short room), it is Koi's bottom sheet of the
//   same rows, as every choice's.
import { cleanup, effect, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Select, type SelectProps } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { family } from "../lib/traits";
import { SearchField } from "./input";
import { ChoiceRow, ChoiceSheet, ChoiceSurface, pickerArrowKeys, PickerBody, shortChoice } from "./picker";
import { controlHeight } from "./scale";
import { hover } from "./states";
import { overlayForm, type OverlayForm } from "./surface";
import { type } from "./type";

type Props = Pick<SelectProps, "class" | "items" | "value" | "onChange"> & {
  accessibilityLabel: string;
  searchLabel?: string;
  /** The trigger, given the press that opens Koi's own surfaces; nsh's `Select` takes the trigger's presses itself. */
  trigger: (open?: () => void) => JSX.Element;
};

/** nsh draws its `Select`'s list as a popup in the desktop family, as a sheet elsewhere. */
const popupSelect = family === "desktop";

/** A list too long for a short room's popover: more rows than a short choice, or one to search. */
const longList = (props: Props) => (props.items?.length ?? 0) > shortChoice || Boolean(props.searchLabel);

export function ValueSelect(props: Props) {
  return popupSelect ? <DesktopSelect {...props} /> : <DrawnSelect {...props} />;
}

/** nsh's `Select`, or Koi's sheet of its rows when the rule says sheet (a touch laptop's finger in a narrow window). */
function DesktopSelect(props: Props) {
  const open = signal(false);
  const sheet = signal<OverlayForm>("popup");
  return (
    <>
      <Select
        class={props.class}
        open={open()}
        onOpenChange={({ open: next }) => {
          const form = next ? overlayForm("choice", longList(props)) : "popup";
          if (form !== "popup") return sheet.set(form);
          open.set(next);
        }}
        items={props.items}
        value={props.value}
        onChange={props.onChange}
        accessibilityLabel={props.accessibilityLabel}
        searchable={!!props.searchLabel}
        searchPlaceholder={props.searchLabel}
        searchAccessibilityLabel={props.searchLabel}
        searchClass={`min-h-(--control) px-3 ${type.body} text-foreground`}
        popupClass="rounded-(--radius) border-(length:--hairline) border-border bg-popover text-popover-foreground shadow-md"
        listClass="p-(--popover-inset)"
        itemClass={`group ${controlHeight} flex-row items-center gap-2.5 rounded-(--radius-control) px-2 py-1 selected:bg-selected ${hover("hover:bg-accent")} focus:bg-accent`}
        renderItem={(item) => <Text class={`min-w-0 flex-1 ${type.label} text-popover-foreground group-selected:font-medium`}>{item.title}</Text>}
        trigger={props.trigger()}
      />
      <ChoiceSheet open={sheet() !== "popup"} full={sheet() === "full-sheet"} onOpenChange={(next) => !next && sheet.set("popup")} accessibilityLabel={props.accessibilityLabel}>
        <SelectBody {...props} open={sheet() !== "popup"} onDone={() => sheet.set("popup")} />
      </ChoiceSheet>
    </>
  );
}

/** Koi's own surface of the rows in either form, where nsh's `Select` would always be a sheet. */
function DrawnSelect(props: Props) {
  const open = signal(false);
  const body = () => <SelectBody {...props} open={open()} onDone={() => open.set(false)} />;
  return (
    <View class={props.class}>
      <ChoiceSurface
        open={open()}
        onOpenChange={open.set}
        trigger={(show) => props.trigger(show)}
        accessibilityLabel={props.accessibilityLabel}
        popoverClass="w-80"
        popoverHeight={560}
        long={longList(props)}
        popover={body}
        sheet={body}
      />
    </View>
  );
}

/** The title, the search field and the rows, the arrows moving along them while `open`; a choice ends with `onDone`. */
function SelectBody(props: Props & { open: boolean; onDone: () => void }) {
  const query = signal("");
  // Each opening searches afresh.
  effect(() => {
    if (props.open) query.set("");
  });
  const rowRefs = new Map<string, ViewRef>();
  const items = () => {
    const search = query().trim().toLowerCase();
    return (props.items ?? []).filter(({ title }) => !search || title.toLowerCase().includes(search));
  };
  const selectable = () => items().filter(({ disabled }) => !disabled);
  pickerArrowKeys(() => props.open, () => selectable().map(({ value }) => rowRefs.get(value)), () => selectable().findIndex(({ value }) => value === props.value));
  return (
    <PickerBody title={props.accessibilityLabel}>
      <If when={props.searchLabel}>
        {(label) => <View class="py-1"><SearchField value={query()} placeholder={label()} onChange={query.set} /></View>}
      </If>
      <If when={!items().length}><Text class={`px-3 py-2 ${type.body} text-muted-foreground`}>No matching options</Text></If>
      <Each of={items()} key={(item) => item.value}>
        {(item) => {
          // The key: a row keeps its value; its ref leaves with it.
          const value = untracked(item).value;
          let mine: ViewRef | undefined;
          cleanup(() => {
            if (rowRefs.get(value) === mine) rowRefs.delete(value);
          });
          return (
            <ChoiceRow
              ref={(ref) => { mine = ref; rowRefs.set(value, ref); }}
              choice={{ id: item().value, label: item().title, disabled: item().disabled }}
              checked={props.value === item().value}
              onPress={() => {
                const next = item();
                if (next.disabled) return;
                props.onDone();
                if (next.value !== props.value) props.onChange?.({ value: next.value });
              }}
            />
          );
        }}
      </Each>
    </PickerBody>
  );
}
