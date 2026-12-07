// Settings' building blocks. A page groups its rows the way the OS's own settings do (`conventions.settingsGroups`):
// iOS's inset grouped cards over a grey page, Material's full-bleed list under colored section headers with no cards or
// corners, and Koi's own boxed groups elsewhere, whose edge follows the OS (a fill on macOS, a hairline border on
// Windows, Linux and the web). Rows stack their control under the label where the page is compact, so a phone's 390
// points never squeeze a label beside a segmented control.
import { type Accessor, Text, View } from "nsh";
import { Button, Radio, RadioGroup, Select, Switch } from "nsh/base";
import { Switch as SystemSwitch } from "nsh-system-controls";
import { Icon } from "../ui/glyph";
import { ChevronDown, ChevronRight } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import { conventions } from "../lib/traits";
import { hosts } from "../app/machines";
import { kindOf, kinds } from "../sidebar/machine";
import { menuPopupClass, menuPopupStyle } from "../ui/actions";
import { type MenuAction, MenuTrigger } from "../ui/menu";
import { type Choice, Picker } from "../ui/picker";
import { controlHeight, corners, iconSize, overlay, rowLarge, tiny } from "../ui/scale";
import { paced } from "../ui/motion";
import { Spinner } from "../ui/spinner";
import { feedback, showsWait, waitPhase } from "../ui/feedback";
import { type } from "../ui/type";
import { compact } from "../ui/space";
import { type SegmentOption, Segmented } from "../ui/segmented";
import { focusRing, hover, press } from "../ui/states";

/** How the OS's settings group their rows (OS axis): `inset` cards (iOS), a `plain` full-bleed list (Android), Koi's
 * boxed groups with a fill for an edge (`plates`, macOS) or a hairline border (`boxed`). */
const grouping = conventions.settingsGroups;

const boxed = {
  page: "bg-background",
  head: "px-1",
  title: `${type.label} font-semibold text-foreground`,
  divider: "border-t-(length:--hairline) border-line first:border-t-0",
};
const look = {
  inset: {
    page: "bg-sidebar dark:bg-background",
    group: `overflow-hidden rounded-(--radius-pane) ${corners} bg-card`,
    head: "px-(--space-inset)",
    title: "text-sm text-muted-foreground",
    divider: "border-t-(length:--hairline) border-line first:border-t-0",
  },
  plain: {
    page: "bg-background",
    group: "",
    head: "px-(--space-inset)",
    title: "text-sm font-medium text-primary",
    divider: "",
  },
  // macOS's grouped forms: the group a quiet fill, no border; its rows parted by hairlines.
  plates: { ...boxed, group: `overflow-hidden rounded-(--radius) ${corners} bg-muted` },
  boxed: { ...boxed, group: `rounded-(--radius) border-(length:--hairline) border-border bg-card` },
}[grouping];

/** From a section's title to its rows: Material's subheader sits on its list; a card keeps a little air. */
const sectionGap = { inset: "gap-1.5", plain: "gap-0.5", plates: "gap-2", boxed: "gap-2" }[grouping];
/** The line between a group's rows, where the OS draws one. */
export const divider = look.divider;
/** A settings page's background, and the padding around its sections: full-bleed lists reach the edges. */
export const pageClass = look.page;
/** The line under a pushed page's header where lists run under it unframed (a scrolled row never reads as clipped). */
export const pageEdge = grouping === "plain" ? "border-t-(length:--hairline) border-line" : "";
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
    <Button
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class={`flex-row items-center gap-3 ${look.divider} px-(--space-inset) py-2 ${rowLarge} ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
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
    </Button>
  );
}

/**
 * A row's value that loads (a machine's models, an agent's health): nothing under `waits.quiet`, then a spinner, held
 * `waits.hold` (`src/ui/motion.ts`), in a slot of a small control's size at the row's end; then `children` with the
 * value. The row keeps its height throughout, and a fast answer never flashes the spinner.
 */
export function Loaded<T extends {}>(props: { value: T | undefined | false; label: string; children: (value: () => T) => JSX.Element }) {
  const phase = waitPhase(() => !props.value);
  const shown = (): T | undefined => (showsWait(phase()) || props.value === false ? undefined : props.value);
  return (
    <If
      when={shown()}
      else={
        <View class={`${tiny} items-center justify-center`}>
          <If when={showsWait(phase())}>
            <Spinner size={iconSize.inline} label={props.label} class="text-faint" />
          </If>
        </View>
      }
    >
      {props.children}
    </If>
  );
}

/** The system's own switch where the OS has one (OS axis, `conventions.systemControls`: it reports its own size and
 * takes the theme's primary for its tint), else Koi's drawn one. */
export const SwitchRow = (props: { label: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <Row label={props.label} detail={props.detail}>
    <If
      when={conventions.systemControls.switch}
      else={
        <Switch
          checked={props.checked}
          onChange={({ checked }) => props.onChange(checked)}
          accessibilityLabel={props.label}
          class={`rounded-full ${focusRing}`}
          // The track's color and the thumb's slide on one pace, the state role's, so the switch reads as one part moving.
          trackClass={`w-11 rounded-full bg-input p-0.5 transition-colors ${paced.state} ease-out motion-reduce:transition-none checked:bg-primary`}
          thumbClass={`size-5 rounded-full bg-white shadow-sm transition-transform ${paced.state} ease-out motion-reduce:transition-none checked:translate-x-5`}
        />
      }
    >
      <SystemSwitch checked={props.checked} onChange={({ checked }) => props.onChange(checked)} accessibilityLabel={props.label} />
    </If>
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
        <Button onPress={open} accessibilityLabel={`${props.label}: ${chosen()?.label ?? ""}`} class={`${look.divider} ${hover("hover:bg-hover")} ${focusRing}`}>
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
export function SegmentedRow<Id extends string>(props: { label: string; detail?: string; options: SegmentOption<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const isCompact = compact();
  return (
    <If when={isCompact()} else={<Row label={props.label} detail={props.detail}><Segmented label={props.label} options={props.options} value={props.value} onChange={props.onChange} /></Row>}>
      <ValueRow label={props.label} detail={props.detail} options={props.options} value={props.value} onChange={props.onChange} />
    </If>
  );
}

/** A choice of several values: where the room is wide, nsh's `Select` at the row's end, a pop-up button that opens as
 * the OS's do (OS axis, nsh's own: over the button with the chosen row on it on macOS, below it on Windows, Linux and
 * the web; elements/select.md); in a compact room the row opens the shared picker. */
export function MenuRow<Id extends string>(props: { label: string; detail?: string; options: readonly MenuAction<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const isCompact = compact();
  const chosen = () => props.options.find((option) => option.id === props.value);
  const optionOf = (value: string | null) => props.options.find((option) => option.id === value);
  return (
    <If
      when={isCompact()}
      else={
        <Row label={props.label} detail={props.detail}>
          <Select
            items={props.options.map((option) => ({ value: option.id, title: option.label }))}
            value={props.value}
            onChange={({ value }) => {
              const option = optionOf(value);
              if (option) props.onChange(option.id);
            }}
            accessibilityLabel={props.label}
            offset={overlay.snug}
            popupClass={menuPopupClass("bottom")}
            popupStyle={menuPopupStyle()}
            itemClass={`group ${controlHeight} flex-row items-center gap-2.5 rounded-(--radius-control) ${corners} px-2 py-1 selected:bg-selected ${hover("hover:bg-accent")} focus:bg-accent`}
            renderItem={(item) => (
              <>
                <If when={optionOf(item.value)?.icon}>{(icon) => <Icon icon={icon()} size={iconSize.control} class="text-muted-foreground" />}</If>
                <Text class={`min-w-0 flex-1 ${type.label} text-popover-foreground group-selected:font-medium`}>{item.title}</Text>
              </>
            )}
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
          <Radio checked={props.value === option().id} onChange={() => (props.onChange(option().id), feedback.selectionChanged())} accessibilityLabel={option().label} class={`group items-center gap-1.5 rounded-(--radius) ${focusRing}`}>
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
