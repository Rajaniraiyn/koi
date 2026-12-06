// Settings' building blocks. A page groups its rows the way the OS's own settings do (`grouping`): iOS's inset
// grouped cards over a grey page, Material's full-bleed list under colored section headers with no cards or corners,
// and the desktops' bordered cards (a browser's too). Rows stack their control under the label where the page is
// compact, so a phone's 390 points never squeeze a label beside a segmented control.
import { type Accessor, Text, View } from "nsh";
import { Button, Radio, RadioGroup, Switch } from "nsh/base";
import { Icon } from "../ui/glyph";
import { ChevronDown, ChevronRight } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import { family, type Family } from "../lib/traits";
import { hosts } from "../sync/machines";
import { kindOf, kinds } from "../sidebar/machine";
import { Menu, type MenuAction, MenuTrigger } from "../ui/menu";
import { type Choice, Picker } from "../ui/picker";
import { controlHeight, iconSize, rowLarge } from "../ui/scale";
import { type } from "../ui/type";
import { compact } from "../ui/space";
import { type SegmentOption, Segmented } from "../ui/segmented";
import { focusRing, hover } from "../ui/states";

/** How the OS's settings group their rows: `inset` cards (iOS), a `plain` full-bleed list (Android), bordered `cards`
 * (the desktops, a browser). */
export type Grouping = "inset" | "plain" | "cards";
const groupings: Record<Family, Grouping> = { ios: "inset", android: "plain", desktop: "cards", touch: "cards" };
export const grouping: Grouping = groupings[family];

const look = {
  inset: {
    page: "bg-sidebar dark:bg-background",
    group: "overflow-hidden rounded-(--radius-pane) bg-card",
    head: "px-(--space-inset)",
    title: "text-sm text-muted-foreground",
    divider: "border-t border-line first:border-t-0",
  },
  plain: {
    page: "bg-background",
    group: "",
    head: "px-(--space-inset)",
    title: "text-sm font-medium text-primary",
    divider: "",
  },
  cards: {
    page: "bg-background",
    group: "rounded-(--radius) border border-border bg-card",
    head: "px-1",
    title: "text-sm font-semibold text-foreground",
    divider: "border-t border-line first:border-t-0",
  },
}[grouping];

/** From a section's title to its rows: Material's subheader sits on its list; a card keeps a little air. */
const sectionGap = { inset: "gap-1.5", plain: "gap-0.5", cards: "gap-2" }[grouping];
/** The line between a group's rows, where the OS draws one. */
export const divider = look.divider;
/** A settings page's background, and the padding around its sections: full-bleed lists reach the edges. */
export const pageClass = look.page;
/** The line under a pushed page's header where lists run under it unframed (a scrolled row never reads as clipped). */
export const pageEdge = grouping === "plain" ? "border-t border-line" : "";
export const pageContent = grouping === "plain" ? "gap-(--space-section) pt-1 pb-(--space-section)" : "gap-(--space-section) px-(--space-inset) pt-3 pb-(--space-section)";
/** The inset of text above the sections (a page's description), lining it up with their titles. */
export const pageLead = look.head;

export function Section(props: { title?: string; detail?: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <View class={sectionGap}>
      <If when={props.title || props.detail || props.action}>
        <View class={`min-h-7 flex-row items-center gap-2 ${look.head}`}>
          <View class="min-w-0 flex-1 gap-0.5">
            <If when={props.title}>{(title) => <Text role="header" class={look.title}>{title()}</Text>}</If>
            <If when={props.detail}>{(detail) => <Text class={`${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
          </View>
          {props.action}
        </View>
      </If>
      <View class={look.group}>{props.children}</View>
    </View>
  );
}

/**
 * A label over an optional detail, its control at the end. `stacked`: the control below the label, always (`true`) or
 * where the page is compact (`"compact"`), for controls too wide to share a phone's row.
 */
export function Row(props: { label: string; detail?: string; icon?: string; stacked?: boolean | "compact"; dense?: boolean; children?: JSX.Element }) {
  const isCompact = compact();
  const below = () => props.stacked === true || (props.stacked === "compact" && isCompact());
  return (
    <View class={`${below() ? "gap-(--space-gap)" : "flex-row items-center gap-(--space-inset)"} ${look.divider} px-(--space-inset) ${props.dense ? `py-1.5 ${controlHeight}` : `py-2 ${rowLarge}`}`}>
      <View class={`${below() ? "" : "flex-1"} min-w-0 flex-row items-center gap-3`}>
        <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.control} class="text-muted-foreground" />}</If>
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class={`${type.body} text-foreground`}>{props.label}</Text>
          <If when={props.detail}>{(detail) => <Text class={`${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** A row that opens a page: its icon, its label and, where the OS draws one, a chevron. */
export function LinkRow(props: { label: string; icon: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class={`flex-row items-center gap-3 ${look.divider} px-(--space-inset) py-2 ${rowLarge} ${hover("hover:bg-hover")} active:bg-selected ${focusRing}`}
    >
      {/* Material's icon sits at the list's own margin, where the section's title starts. */}
      <If when={grouping !== "plain"} else={<Icon icon={props.icon} size={iconSize.control} class="text-muted-foreground" />}>
        <View class="size-(--control-sm) items-center justify-center rounded-(--radius-control) bg-muted">
          <Icon icon={props.icon} size={iconSize.control} class="text-foreground" />
        </View>
      </If>
      <Text class={`flex-1 ${type.body} text-foreground`}>{props.label}</Text>
      <If when={grouping !== "plain"}>
        <Icon icon={ChevronRight} size={iconSize.inline} class="text-faint" />
      </If>
    </View>
  );
}

export const SwitchRow = (props: { label: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <Row label={props.label} detail={props.detail}>
    <Switch
      checked={props.checked}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      class={`rounded-full ${focusRing}`}
      trackClass="w-11 rounded-full bg-input p-0.5 transition-colors motion-reduce:transition-none checked:bg-primary"
      thumbClass="size-5 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none checked:translate-x-5"
    />
  </Row>
);

/** A row that shows its current value and a chevron, and opens the shared `Picker` over its choices: where a segmented
 * control would not fit the row (a compact room), and for any choice too long for one. The whole row is the target. */
function ValueRow<Id extends string>(props: { label: string; detail?: string; options: readonly Choice<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const chosen = () => props.options.find((option) => option.id === props.value);
  return (
    <Picker
      value={props.value}
      choices={props.options}
      onChange={props.onChange}
      accessibilityLabel={props.label}
      title={props.label}
      trigger={(open) => (
        <Button onPress={open} accessibilityLabel={`${props.label}: ${chosen()?.label ?? ""}`} class={`${look.divider} ${hover("hover:bg-hover")} active:bg-selected ${focusRing}`}>
          <Row label={props.label} detail={props.detail}>
            <View class="max-w-[65%] shrink-0 flex-row items-center gap-1.5 px-2">
              <Text class="line-clamp-1 shrink text-sm font-medium text-foreground">{chosen()?.label}</Text>
              <Icon icon={ChevronDown} size={iconSize.inline} class="text-faint" />
            </View>
          </Row>
        </Button>
      )}
    />
  );
}

/** A short choice: a segmented control at the row's end where the room is wide, else the row opens a picker. Every
 * choice of a page takes this form, so a page's rows read alike. */
export function ChoiceRow<Id extends string>(props: { label: string; detail?: string; options: SegmentOption<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const isCompact = compact();
  return (
    <If when={isCompact()} else={<Row label={props.label} detail={props.detail}><Segmented label={props.label} options={props.options} value={props.value} onChange={props.onChange} /></Row>}>
      <ValueRow label={props.label} detail={props.detail} options={props.options} value={props.value} onChange={props.onChange} />
    </If>
  );
}

export function MenuRow<Id extends string>(props: { label: string; detail?: string; options: readonly MenuAction<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const isCompact = compact();
  const chosen = () => props.options.find((option) => option.id === props.value);
  return (
    <If
      when={isCompact()}
      else={
        <Row label={props.label} detail={props.detail}>
          <Menu
            refocus={false}
            items={props.options.map((option) => ({ ...option, checked: option.id === props.value }))}
            onSelect={props.onChange}
            accessibilityLabel={props.label}
            trigger={<MenuTrigger label={chosen()?.label} icon={chosen()?.icon} accessibilityLabel={props.label} chevron />}
          />
        </Row>
      }
    >
      <ValueRow label={props.label} detail={props.detail} options={props.options.map(({ id, label, icon }) => ({ id, label, icon }))} value={props.value} onChange={props.onChange} />
    </If>
  );
}

export function Tiles<T extends { id: string; label: string }>(props: {
  label: string;
  of: T[];
  value: T["id"];
  onChange: (id: T["id"]) => void;
  gap?: string;
  picture: (option: Accessor<T>) => JSX.Element;
  icon?: (option: T) => string;
}) {
  return (
    <RadioGroup axis="horizontal" accessibilityLabel={props.label} class={`flex-row flex-wrap ${props.gap ?? "gap-3"}`}>
      <Each of={props.of}>
        {(option) => (
          <Radio checked={props.value === option().id} onChange={() => props.onChange(option().id)} accessibilityLabel={option().label} class={`group items-center gap-1.5 rounded-(--radius) ${focusRing}`}>
            <View class="rounded-(--radius) border-2 border-transparent p-0.5 group-checked:border-primary">{props.picture(option)}</View>
            <View class="flex-row items-center gap-1.5">
              <If when={props.icon}>{(icon) => <Icon icon={icon()(option())} size={iconSize.inline} class="text-muted-foreground group-checked:text-foreground" />}</If>
              <Text class="text-xs text-muted-foreground group-checked:font-medium group-checked:text-foreground">{option().label}</Text>
            </View>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}

export function PerMachine(props: { empty: string; each: (props: { host: Host }) => JSX.Element }) {
  const Part = props.each;
  return (
    <>
      <Each of={hosts()}>
        {(host) => (
          <>
            <If when={hosts().length > 1}>
              <View class={`flex-row items-center gap-2 ${look.divider} px-4 pt-3 pb-1`}>
                <Icon icon={kinds[kindOf(host())].icon} size={iconSize.inline} class="text-faint" />
                <Text class="text-xs font-medium text-faint">{host().name}</Text>
              </View>
            </If>
            <Part host={host()} />
          </>
        )}
      </Each>
      <If when={!hosts().length}>
        <Row label="No machine connected" detail={props.empty} />
      </If>
    </>
  );
}
