// The pieces Settings' pages are composed of, so a new setting is one line: a `Section` (a titled card), its rows
// (`Row` is the layout: label, detail, control; `SwitchRow`, `ChoiceRow` and `MenuRow` bind one control to a value),
// `Tiles` for a choice that is drawn, and `PerMachine` for what each connected machine answers for itself.
import { type Accessor, Text, View } from "nsh";
import { Radio, RadioGroup, Switch } from "nsh/base";
import { Icon } from "nsh-icon";
import { Laptop, Server } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import { touch } from "../lib/platform";
import { hosts, local } from "../sync/machines";
import { focusRing } from "../ui/focus-ring";
import { Menu, type MenuAction, MenuTrigger } from "../ui/menu";
import { controlHeight, iconSize } from "../ui/scale";

/** A group of settings: its title (and what it is about), then its rows in one rounded card. */
export function Section(props: { title: string; detail?: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <View class="gap-2.5">
      <View class="min-h-7 flex-row items-center gap-2 px-1">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text role="header" class="text-sm font-semibold text-foreground">{props.title}</Text>
          <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
        </View>
        {props.action}
      </View>
      <View class="rounded-(--radius) border border-border bg-card">{props.children}</View>
    </View>
  );
}

/** A row of a section: a label over an optional detail, its control at the end (`stacked`: below); a line between rows. */
export function Row(props: { label: string; detail?: string; icon?: string; stacked?: boolean; dense?: boolean; children?: JSX.Element }) {
  return (
    <View class={`${props.stacked ? "gap-3" : "flex-row items-center gap-4"} border-t border-line px-4 first:border-t-0 ${props.dense ? `py-1.5 ${controlHeight}` : `py-3 ${touch ? "min-h-14" : "min-h-12"}`}`}>
      <View class={`${props.stacked ? "" : "flex-1"} min-w-0 flex-row items-center gap-3`}>
        <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.base} class="text-muted-foreground" />}</If>
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm text-foreground">{props.label}</Text>
          <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** A setting that is on or off, taking effect at once. */
export const SwitchRow = (props: { label: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <Row label={props.label} detail={props.detail}>
    <Switch
      checked={props.checked}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      class={`rounded-full ${focusRing}`}
      trackClass="w-11 rounded-full bg-input p-0.5 transition-colors checked:bg-primary"
      thumbClass="size-5 rounded-full bg-background shadow-sm transition-transform checked:translate-x-5 checked:bg-primary-foreground"
    />
  </Row>
);

type Option<Id extends string> = { id: Id; label: string; icon?: string };

/** A choice of a few, side by side: one silhouette, the chosen segment raised. */
export function Segmented<Id extends string>(props: { label: string; options: Option<Id>[]; value: Id; onChange: (id: Id) => void }) {
  return (
    <RadioGroup axis="horizontal" accessibilityLabel={props.label} class="flex-row rounded-(--radius-control) border border-input bg-muted p-0.5">
      <Each of={props.options}>
        {(option) => (
          <Radio
            checked={props.value === option().id}
            onChange={() => props.onChange(option().id)}
            class={`group ${touch ? "min-h-(--control-touch)" : "min-h-(--control-sm)"} flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-3 hover:bg-hover checked:bg-background checked:shadow-sm ${focusRing}`}
          >
            <If when={option().icon}>{(icon) => <Icon icon={icon()} size={iconSize.small} class="text-muted-foreground group-checked:text-foreground" />}</If>
            <Text class="text-sm text-muted-foreground group-checked:text-foreground">{option().label}</Text>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}

/** A setting of a few choices, side by side; its label names the group. */
export const ChoiceRow = <Id extends string>(props: { label: string; detail?: string; options: Option<Id>[]; value: Id; onChange: (id: Id) => void }) => (
  <Row label={props.label} detail={props.detail}>
    <Segmented label={props.label} options={props.options} value={props.value} onChange={props.onChange} />
  </Row>
);

/** A setting of many choices, from a menu (the system's own where it has menus: iOS, Android); the trigger shows the chosen one. */
export function MenuRow<Id extends string>(props: { label: string; detail?: string; options: readonly MenuAction<Id>[]; value: Id; onChange: (id: Id) => void }) {
  const chosen = () => props.options.find((option) => option.id === props.value);
  return (
    <Row label={props.label} detail={props.detail}>
      <Menu
        refocus={false}
        items={props.options.map((option) => ({ ...option, checked: option.id === props.value }))}
        onSelect={props.onChange}
        accessibilityLabel={props.label}
        trigger={<MenuTrigger label={chosen()?.label} icon={chosen()?.icon} accessibilityLabel={props.label} chevron />}
      />
    </Row>
  );
}

/** A choice that is drawn: each tile a picture of its option over a caption, the chosen one ringed in the primary color. */
export function Tiles<T extends { id: string; label: string }>(props: {
  label: string;
  of: T[];
  value: T["id"];
  onChange: (id: T["id"]) => void;
  gap?: string;
  /** The option drawn. */
  picture: (option: Accessor<T>) => JSX.Element;
  /** An icon before the caption. */
  icon?: (option: T) => string;
}) {
  return (
    <RadioGroup axis="horizontal" accessibilityLabel={props.label} class={`flex-row flex-wrap ${props.gap ?? "gap-3"}`}>
      <Each of={props.of}>
        {(option) => (
          <Radio checked={props.value === option().id} onChange={() => props.onChange(option().id)} accessibilityLabel={option().label} class={`group items-center gap-1.5 rounded-(--radius) ${focusRing}`}>
            <View class="rounded-(--radius) border-2 border-transparent p-0.5 group-checked:border-primary">{props.picture(option)}</View>
            <View class="flex-row items-center gap-1.5">
              <If when={props.icon}>{(icon) => <Icon icon={icon()(option())} size={iconSize.small} class="text-muted-foreground group-checked:text-foreground" />}</If>
              <Text class="text-xs text-muted-foreground group-checked:font-medium group-checked:text-foreground">{option().label}</Text>
            </View>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  );
}

/** Each connected machine's part of a section, titled with its name when there are several. */
export function PerMachine(props: { empty: string; each: (props: { host: Host }) => JSX.Element }) {
  const Part = props.each;
  return (
    <>
      <Each of={hosts()}>
        {(host) => (
          <>
            <If when={hosts().length > 1}>
              <View class="flex-row items-center gap-2 border-t border-line px-4 pt-3 pb-1 first:border-t-0">
                <Icon icon={host() === local ? Laptop : Server} size={iconSize.small} class="text-faint" />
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
