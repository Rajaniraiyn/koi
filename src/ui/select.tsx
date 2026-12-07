import { effect, signal, Text } from "nsh";
import { Select, type SelectProps } from "nsh/base";
import { controlHeight } from "./scale";
import { hover } from "./states";
import { SheetHost } from "./sheet";
import { type } from "./type";

/** Koi's styling for NSH's single-value selector. */
export function ValueSelect(props: SelectProps) {
  const host = SheetHost();
  const opened = signal(false);
  effect(() => {
    if (!host || !(props.open ?? opened())) return;
    host(true);
    return () => host(false);
  });
  return (
    <Select
      searchClass="min-h-(--control) px-3 text-sm text-foreground"
      popupClass="rounded-(--radius) border-(length:--hairline) border-border bg-popover shadow-md"
      listClass="p-1"
      itemClass={`group ${controlHeight} flex-row items-center gap-2.5 rounded-(--radius-control) px-2 py-1 selected:bg-selected ${hover("hover:bg-accent")} focus:bg-accent`}
      renderItem={(item) => <Text class={`min-w-0 flex-1 ${type.label} text-popover-foreground group-selected:font-medium`}>{item.title}</Text>}
      {...props}
      onOpenChange={(event) => {
        opened.set(event.open);
        props.onOpenChange?.(event);
      }}
    />
  );
}
