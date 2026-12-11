// Settings' building blocks. A page groups its rows the way the OS's own settings do (`conventions.settingsGroups`):
// iOS's inset grouped cards over a grey page, Material's full-bleed list under colored section headers with no cards or
// corners, and Koi's own boxed groups elsewhere, whose edge follows the OS (a fill on macOS, a hairline border on
// Windows, Linux and the web). Rows stack their control under the label where the page is compact, so a phone's 390
// points never squeeze a label beside a segmented control. The page is the `@container/page` (`settings.tsx`): what
// only looks different in a narrow page reads `@max-medium/page:`, and `compact()` decides only what changes beyond a
// look (a segmented control giving way to a picker).
//
// Settings' search (`search.tsx`) finds a row by its label: picking a result sets `target`, and the row of that label
// on that page, once it is shown, scrolls itself into view and holds the selection's fill a moment.
import { type Accessor, cleanup, context, effect, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Button, Radio, RadioGroup } from "nsh/base";
import { ActionRow } from "../ui/action-row";
import { Icon } from "../ui/glyph";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import type { SettingsSection } from "../app/nav";
import { conventions } from "../lib/traits";
import { hosts } from "../app/machines";
import { kindOf, kinds } from "../sidebar/machine";
import { MenuTrigger } from "../ui/menu";
import { ValueSelect } from "../ui/select";
import { controlHeight, corners, iconSize, rowLarge, tiny } from "../ui/scale";
import { ToggleSwitch } from "../ui/switch";
import { Spinner } from "../ui/spinner";
import { feedback, showsWait, waitPhase } from "../ui/feedback";
import { type } from "../ui/type";
import { compact } from "../ui/space";
import { type SegmentOption, Segmented } from "../ui/segmented";
import { focusRing, hover, press } from "../ui/states";
import { paced } from "../ui/motion";
import * as icon from "../ui/icon";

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
    title: `${type.body} text-muted-foreground`,
    divider: "border-t-(length:--hairline) border-line first:border-t-0",
  },
  plain: {
    page: "bg-background",
    group: "",
    head: "px-(--space-inset)",
    title: `${type.body} font-medium text-primary`,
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
/** The inset of what sits above a page's sections across its width (the search field atop the list of pages): a
 * full-bleed list has no padding of its own to give it. */
export const pageInset = grouping === "plain" ? "px-(--space-inset)" : "";

/** The page a row is on, which `Panes` provides around each page's body: two pages may share a label ("Model"), and
 * the page being left is still shown in the turn a result opens the next. */
export const OnPage = context<SettingsSection | undefined>(undefined);
/** The row a search result asks for, until that row shows it. */
export const target = signal<{ page: SettingsSection; label: string }>();
/** How long a row found by search keeps the selection's fill, as System Settings' highlight stays a moment. */
const litFor = 1500;

/** A row or a section `target` may name: its ref and whether it is lit now. The row of the label scrolls itself into
 * view once it is both shown and asked for, whichever comes last (a pushed page shows a turn after the pick). */
function findable(label: () => string | undefined) {
  const page = OnPage();
  const ref = signal<ViewRef>();
  const lit = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const asked = target();
    const view = ref();
    if (!asked || !view || asked.label !== label() || (page !== undefined && asked.page !== page)) return;
    untracked(() => target.set(undefined));
    view.reveal({ vertical: "center" });
    lit.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => lit.set(false), litFor);
  });
  cleanup(() => clearTimeout(timer));
  // The selection's own fill, fading out where motion is allowed; no colour of its own.
  return { ref: ref.set, lit: () => `transition-colors ${paced.morph} motion-reduce:transition-none ${lit() ? "bg-selected" : ""}` };
}

export function Section(props: { title?: string; detail?: string; action?: JSX.Element; children: JSX.Element }) {
  const found = findable(() => props.title);
  return (
    <View class={sectionGap}>
      <If when={props.title || props.detail || props.action}>
        {/* A section's action goes under its title and detail in a narrow page, so a detail never wraps into a column. */}
        <View ref={found.ref} class={`rounded-(--radius-control) ${found.lit()}`}>
          <ActionRow class={`min-h-7 justify-center ${look.head}`} actions={props.action}>
            <View class="gap-0.5">
              <If when={props.title}>{(title) => <Text role="header" class={look.title}>{title()}</Text>}</If>
              <If when={props.detail}>{(detail) => <Text class={`${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
            </View>
          </ActionRow>
        </View>
      </If>
      <View class={look.group}>{props.children}</View>
    </View>
  );
}

/** Where a row puts its control (`Row`'s `stacked`): at its end, below its label, or below it in a narrow page alone. */
const placements = {
  beside: { row: "flex-row items-center gap-(--space-inset)", label: "flex-1" },
  below: { row: "gap-(--space-gap)", label: "" },
  compact: {
    row: "flex-row items-center gap-(--space-inset) @max-medium/page:flex-col @max-medium/page:items-stretch @max-medium/page:gap-(--space-gap)",
    label: "flex-1 @max-medium/page:flex-none",
  },
};

/**
 * A label over an optional detail, its control at the end. `stacked`: the control below the label, always (`true`) or
 * where the page is compact (`"compact"`), for controls too wide to share a phone's row.
 */
export function Row(props: { label: string; detail?: string; icon?: string; stacked?: boolean | "compact"; dense?: boolean; children?: JSX.Element }) {
  const placed = () => placements[props.stacked === "compact" ? "compact" : props.stacked ? "below" : "beside"];
  const found = findable(() => props.label);
  return (
    <View ref={found.ref} testID={`setting:${props.label}`} class={`${placed().row} ${look.divider} px-(--space-inset) ${props.dense ? `py-1.5 ${controlHeight}` : `py-2 ${rowLarge}`} ${found.lit()}`}>
      <View class={`${placed().label} min-w-0 flex-row items-center gap-3`}>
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
export function LinkRow(props: { label: string; accessibilityLabel?: string; icon: string; onPress: () => void; ref?: (ref: ViewRef) => void }) {
  return (
    <Button
      ref={props.ref}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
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
        <Icon icon={icon.chevronRight} size={iconSize.inline} class="text-faint" />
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
export const SwitchRow = (props: { label: string; accessibilityLabel?: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void; reset?: () => void }) => (
  <Row label={props.label} detail={props.detail}>
    <View class="flex-row items-center gap-2">
      <If when={props.reset}>
        <Button onPress={() => props.reset?.()} accessibilityLabel={`Reset ${props.label}`} class="min-h-8 justify-center px-1">
          <Text class={`${type.meta} text-muted-foreground`}>Reset</Text>
        </Button>
      </If>
      <ToggleSwitch label={props.accessibilityLabel ?? props.label} checked={props.checked} onChange={props.onChange} />
    </View>
  </Row>
);

/** A short choice: a segmented control at the row's end where the room is wide, else the row opens a picker. Every
 * choice of a page takes this form, so a page's rows read alike. */
export function SegmentedRow<Id extends string>(props: { label: string; detail?: string; options: SegmentOption<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const isCompact = compact();
  return (
    <If when={isCompact()} else={<Row label={props.label} detail={props.detail}><Segmented label={props.label} options={props.options} value={props.value} onChange={props.onChange} /></Row>}>
      <MenuRow label={props.label} detail={props.detail} options={props.options} value={props.value} onChange={props.onChange} />
    </If>
  );
}

/** Anchored on desktop, with the shared picker sheet on handhelds. */
export function MenuRow<Id extends string>(props: {
  label: string;
  accessibilityLabel?: string;
  detail?: string;
  options: readonly { id: Id; label: string; icon?: string }[];
  value: Id;
  onChange: (id: Id) => void;
  searchLabel?: string;
}) {
  const chosen = () => props.options.find((item) => item.id === props.value);
  const label = props.accessibilityLabel ?? props.label;
  return (
    <Row label={props.label} detail={props.detail}>
      <ValueSelect
        class="max-w-[65%] shrink-0"
        items={props.options.map((item) => ({ value: item.id, title: item.label }))}
        value={props.value}
        onChange={({ value }) => {
          const item = props.options.find((option) => option.id === value);
          if (item) props.onChange(item.id);
        }}
        accessibilityLabel={label}
        searchLabel={props.searchLabel}
        trigger={(open) => <MenuTrigger onPress={open} label={chosen()?.label} icon={chosen()?.icon} accessibilityLabel={label} chevron />}
      />
    </Row>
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
              <Text class={`${type.meta} text-muted-foreground group-checked:font-medium group-checked:text-foreground`}>{option().label}</Text>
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
                <Text class={`${type.meta} font-medium text-faint`}>{host().name}</Text>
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
