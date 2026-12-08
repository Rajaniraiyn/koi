import { signal, Text, View, type ViewRef } from "nsh";
import { Select, type SelectProps } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { handheld } from "../lib/traits";
import { SearchField } from "./input";
import { ChoiceRow, pickerArrowKeys, PickerBody } from "./picker";
import { controlHeight } from "./scale";
import { hover } from "./states";
import { BottomSheet } from "./sheet";
import { type } from "./type";

type Props = Pick<SelectProps, "class" | "items" | "value" | "onChange"> & {
  accessibilityLabel: string;
  searchLabel?: string;
  trigger: (open?: () => void) => JSX.Element;
};

/** NSH's anchored select on desktop, and the shared native picker sheet on handhelds. */
export function ValueSelect(props: Props) {
  if (handheld) return <SelectSheet {...props} />;
  return (
    <Select
      class={props.class}
      items={props.items}
      value={props.value}
      onChange={props.onChange}
      accessibilityLabel={props.accessibilityLabel}
      searchable={!!props.searchLabel}
      searchPlaceholder={props.searchLabel}
      searchAccessibilityLabel={props.searchLabel}
      searchClass="min-h-(--control) px-3 text-sm text-foreground"
      popupClass="rounded-(--radius) border-(length:--hairline) border-border bg-popover text-popover-foreground shadow-md"
      listClass="p-1"
      itemClass={`group ${controlHeight} flex-row items-center gap-2.5 rounded-(--radius-control) px-2 py-1 selected:bg-selected ${hover("hover:bg-accent")} focus:bg-accent`}
      renderItem={(item) => <Text class={`min-w-0 flex-1 ${type.label} text-popover-foreground group-selected:font-medium`}>{item.title}</Text>}
      trigger={props.trigger()}
    />
  );
}

function SelectSheet(props: Props) {
  const open = signal(false);
  const query = signal("");
  const rowRefs = new Map<string, ViewRef>();
  const items = () => {
    const search = query().trim().toLowerCase();
    return (props.items ?? []).filter(({ title }) => !search || title.toLowerCase().includes(search));
  };
  const selectable = () => items().filter(({ disabled }) => !disabled);
  pickerArrowKeys(open, () => selectable().map(({ value }) => rowRefs.get(value)), () => selectable().findIndex(({ value }) => value === props.value));
  return (
    <View class={props.class}>
      {props.trigger(() => { query.set(""); open.set(true); })}
      <BottomSheet open={open()} onOpenChange={open.set} accessibilityLabel={props.accessibilityLabel}>
        <PickerBody title={props.accessibilityLabel}>
          <If when={props.searchLabel}>
            {(label) => <View class="px-2 py-1"><SearchField value={query()} placeholder={label()} onChange={query.set} /></View>}
          </If>
          <If when={!items().length}><Text class="px-3 py-2 text-sm text-muted-foreground">No matching options</Text></If>
          <Each of={items()} key={(item) => item.value}>
            {(item) => <ChoiceRow
              ref={(ref) => { rowRefs.set(item().value, ref); }}
              choice={{ id: item().value, label: item().title, disabled: item().disabled }}
              checked={props.value === item().value}
              onPress={() => {
                const next = item();
                if (next.disabled) return;
                open.set(false);
                if (next.value !== props.value) props.onChange?.({ value: next.value });
              }}
            />}
          </Each>
        </PickerBody>
      </BottomSheet>
    </View>
  );
}
