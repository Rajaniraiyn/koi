import { colorScheme, Text, View } from "nsh";
import { ColorPicker, ColorSwatch, TextView } from "nsh/base";
import { Icon } from "../ui/glyph";
import { Check, ChevronDown, ChevronRight, Moon, RotateCcw, Sun, SunMoon } from "nsh-icon-lucide";
import base from "../../theme.json";
import { feedback } from "../ui/feedback";
import { cells, os } from "../lib/traits";
import { compact, stacked } from "../ui/space";
import { Button } from "../ui/button";
import { focusRing } from "../ui/states";
import { iconSize } from "../ui/scale";
import { accentOf, accents, type Mode, paletteOf, type Palette, palettes } from "../theme/palettes";
import { SegmentedRow, MenuRow, Row, Section, SwitchRow, Tiles } from "./parts";
import {
  codeFonts,
  codeSizes,
  conversationBackground,
  densityChoices,
  display,
  look,
  proseLeading,
  proseSizes,
  resetLook,
  type Scheme,
  setDisplay,
  setLook,
  typeChoices,
} from "../theme/preferences";

/** The main pane's inset and the conversation's width matter only side by side: a stacked page is the window. */
const paneChoices = () => !cells && !stacked();

const schemes: { id: Scheme; label: string; icon: string }[] = [
  { id: "system", label: "System", icon: SunMoon },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

const activityModes = [
  { id: "full", label: "Full activity", detail: "Show tool groups and narration." },
  { id: "failures", label: "Keep failures", detail: "Show running tools and keep failures when they finish." },
  { id: "quiet", label: "Quiet", detail: "Keep narration, failures and requests for input." },
  { id: "zen", label: "Zen", detail: "Keep final replies, failures and requests for input." },
] as const;

/** A palette's token in `mode`, over theme.json's, with `var(--…)` references followed. */
function tokenOf(palette: Palette, mode: Mode, name: string) {
  const vars: Record<string, string> = { ...base.cssVars[mode], ...palette[mode] };
  let value = vars[name];
  while (value?.startsWith("var(--")) value = vars[value.slice(6, -1)];
  return value;
}

function Miniature(props: { mode: Mode; side?: "left" | "right" }) {
  const color = (name: string) => tokenOf(paletteOf(look().palette), props.mode, name);
  const fill = (name: string) => ({ backgroundColor: color(name) });
  return (
    <View class={`absolute inset-y-0 ${props.side === "right" ? "right-0" : "left-0"} w-28 flex-row`} style={fill("background")}>
      <View class="w-8 gap-1 border-r-(length:--hairline) p-1.5" style={{ ...fill("sidebar"), borderColor: color("sidebar-border") }}>
        <View class="h-1 w-4 rounded-full" style={fill("faint")} />
        <View class="mt-1 h-1.5 rounded-xs" style={fill("raised")} />
        <View class="h-1.5 rounded-xs" style={fill("border")} />
        <View class="h-1.5 rounded-xs" style={fill("border")} />
      </View>
      <View class="flex-1 justify-between p-1.5">
        <View class="h-2.5 w-9 self-end rounded-sm" style={fill("raised")} />
        <View class="gap-1">
          <View class="h-1 w-14 rounded-full" style={fill("faint")} />
          <View class="h-1 w-10 rounded-full" style={fill("border")} />
        </View>
        <View class="h-4.5 flex-row items-center justify-end rounded-sm border-(length:--hairline) px-0.5" style={{ ...fill("card"), borderColor: color("border") }}>
          <View class="size-3 rounded-full" style={{ backgroundColor: accentOf(look().accent).color[props.mode] }} />
        </View>
      </View>
    </View>
  );
}

/** A window in miniature; a compact page shows less of it, so the three fit one row of a phone. */
function SchemePreview(props: { scheme: Scheme }) {
  const isCompact = compact();
  return (
    <View class="overflow-hidden rounded-md border-(length:--hairline) border-border">
      <View class={`relative ${isCompact() ? "h-15 w-22" : "h-18 w-28"} flex-row overflow-hidden`}>
        <If when={props.scheme === "system"} else={<Miniature mode={props.scheme === "dark" ? "dark" : "light"} />}>
          <View class={`relative ${isCompact() ? "w-11" : "w-14"} overflow-hidden`}>
            <Miniature mode="light" />
          </View>
          <View class={`relative ${isCompact() ? "w-11" : "w-14"} overflow-hidden`}>
            <Miniature mode="dark" side="right" />
          </View>
        </If>
      </View>
    </View>
  );
}

function PaletteSwatch(props: { palette: Palette }) {
  const color = (name: string) => tokenOf(props.palette, colorScheme(), name);
  return (
    <View class="h-9 w-14 flex-row overflow-hidden rounded-md border-(length:--hairline)" style={{ backgroundColor: color("background"), borderColor: color("border") }}>
      <View class="w-3.5 border-r-(length:--hairline)" style={{ backgroundColor: color("sidebar"), borderColor: color("sidebar-border") }} />
      <View class="flex-1 justify-center gap-1 px-1.5">
        <View class="h-1 w-6 rounded-full" style={{ backgroundColor: color("foreground") }} />
        <View class="h-1 w-5 rounded-full" style={{ backgroundColor: color("muted-foreground") }} />
        <View class="h-1 w-3 rounded-full" style={{ backgroundColor: color("faint") }} />
      </View>
    </View>
  );
}

// The class names the conversation's Markdown uses, so the sample is the real thing.
const sampleProse = () => ({
  root: `gap-2.5 text-(length:--text-prose) ${proseLeading()} text-foreground`,
  code: "rounded-sm bg-muted px-1 py-px font-mono text-(length:--text-code)",
  codeBlock: "overflow-hidden rounded-(--radius) border-(length:--hairline) border-line bg-card",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
});
const sampleShort = "Resolve it from the test's own file:\n\n```ts\nconst config = load(\"config.json\");\n```";
const sampleReply = [
  "The test reads `config.json` from the folder it runs in. Resolve it from the test's own file:",
  "```ts\nconst config = new URL(\"./config.json\", import.meta.url);\nexpect(await read(config)).toMatchObject({ retries: 3 });\n```",
].join("\n\n");

function Sample() {
  const isCompact = compact();
  return (
    <View accessibilityLabel="Preview" class="gap-2 bg-card px-3 py-2.5">
      <If when={!isCompact()}>
        <View class="items-end">
          <View class="max-w-[85%] rounded-(--radius-pane) bg-secondary px-4 py-2.5">
            <Text class={`text-(length:--text-prose) ${proseLeading()} text-secondary-foreground`}>Why does the config test fail in CI?</Text>
          </View>
        </View>
      </If>
      <View class="flex-row items-center gap-1.5">
        <Icon icon={display().expandTools ? ChevronDown : ChevronRight} size={iconSize.inline} class="text-muted-foreground" />
        <Text class="text-sm text-muted-foreground">Ran bun test config</Text>
      </View>
      <TextView markdown={isCompact() ? sampleShort : sampleReply} classes={sampleProse()} codeBlockScrollbar={false} />
    </View>
  );
}

function AppearancePreview() {
  return (
    <View class="relative px-4 py-2">
      <View class="overflow-hidden rounded-(--radius-pane) border-(length:--hairline) border-border bg-card" style={{ backgroundImage: conversationBackground() }}>
        <Sample />
      </View>
      <View class="absolute top-3 right-5">
        <Button variant="ghost" icon={RotateCcw} label="Reset" accessibilityLabel="Reset appearance" onPress={resetLook} />
      </View>
    </View>
  );
}

/** Where each system sets its text size; macOS has none for apps. */
const systemTextSize: Record<string, string> = {
  ios: "Settings › Display & Brightness › Text Size",
  android: "Settings › Display › Font size",
  windows: "Settings › Accessibility › Text size",
  linux: "Your desktop's text scaling",
  web: "Your browser's text size",
};

const points = (sizes: number[]) => sizes.map((size) => ({ id: String(size), label: `${size} pt` }));
const times = {
  relative: "How long ago each session changed.",
  absolute: "When each session changed: today's time, else its day.",
  off: "Sessions show no time.",
};

export function Appearance() {
  const isCompact = compact();
  return (
    <>
      <AppearancePreview />
      <Section title="Theme" detail={look().scheme === "system" ? "Follows your system's appearance." : undefined}>
        <View class="p-4">
          <Tiles label="Theme" gap={isCompact() ? "gap-3" : "gap-4"} of={schemes} value={look().scheme} onChange={(id) => setLook({ scheme: id })} icon={(scheme) => scheme.icon} picture={(each) => <SchemePreview scheme={each().id} />} />
        </View>
        <Row stacked label="Palette" detail={paletteOf(look().palette).detail}>
          <Tiles label="Palette" of={palettes} value={look().palette} onChange={(palette) => setLook({ palette })} picture={(each) => <PaletteSwatch palette={each()} />} />
        </Row>
        <Row stacked="compact" label="Accent" detail={`${accentOf(look().accent).label}: buttons, selection and focus rings.`}>
          <ColorPicker value={accentOf(look().accent).color[colorScheme()]} class={`flex-row flex-wrap ${isCompact() ? "gap-3" : "justify-end gap-2"}`}>
            <Each of={accents}>
              {(each) => (
                <ColorSwatch
                  color={each().color[colorScheme()]}
                  accessibilityLabel={each().label}
                  onPress={() => (setLook({ accent: each().id }), feedback.selectionChanged())}
                  class={`group size-(--swatch) items-center justify-center rounded-full border-(length:--hairline) border-border ${focusRing}`}
                >
                  <View class="opacity-0 group-selected:opacity-100">
                    <Icon icon={Check} size={iconSize.inline} class="text-primary-foreground" />
                  </View>
                </ColorSwatch>
              )}
            </Each>
          </ColorPicker>
        </Row>
      </Section>
      <If when={typeChoices}>
        <Section title="Text" detail={systemTextSize[os] ? `Sizes grow with your system's text size (${systemTextSize[os]}).` : undefined}>
          <MenuRow label="Reply text size" detail="The conversation's text." options={points(proseSizes)} value={String(look().proseSize)} onChange={(size) => setLook({ proseSize: Number(size) })} />
          <SegmentedRow
            label="Line height"
            options={[
              { id: "comfortable", label: "Relaxed" },
              { id: "compact", label: "Compact" },
            ]}
            value={look().leading}
            onChange={(leading) => setLook({ leading })}
          />
          <MenuRow label="Code text size" detail="Code blocks, diffs and files." options={points(codeSizes)} value={String(look().codeSize)} onChange={(size) => setLook({ codeSize: Number(size) })} />
          <If when={codeFonts.length}>
            <MenuRow label="Code font" options={codeFonts.map((font) => ({ id: font.family, label: font.label }))} value={look().codeFont} onChange={(codeFont) => setLook({ codeFont })} />
          </If>
        </Section>
        <Section title="Layout">
          <If when={densityChoices()}>
            <SegmentedRow
              label="Density"
              detail="The height of rows, buttons and fields."
              options={[
                { id: "comfortable", label: "Comfortable" },
                { id: "compact", label: "Compact" },
              ]}
              value={look().density}
              onChange={(density) => setLook({ density })}
            />
          </If>
          <If when={paneChoices()}>
            <SegmentedRow
              label="Main pane"
              detail="Inset as an island on the window, or flush beside the sidebar, edge to edge."
              options={[
                { id: "inset", label: "Inset" },
                { id: "flush", label: "Flush" },
              ]}
              value={look().pane}
              onChange={(pane) => setLook({ pane })}
            />
          </If>
          <SegmentedRow
            label="Corners"
            detail="How round buttons, cards and the pane are."
            options={[
              { id: "rounded", label: "Rounded" },
              { id: "subtle", label: "Subtle" },
              { id: "square", label: "Square" },
            ]}
            value={look().corners}
            onChange={(corners) => setLook({ corners })}
          />
          <If when={paneChoices()}>
            <SegmentedRow
              label="Conversation width"
              detail="How wide replies and the composer grow in a large window."
              options={[
                { id: "default", label: "Default" },
                { id: "wide", label: "Wide" },
              ]}
              value={look().width}
              onChange={(width) => setLook({ width })}
            />
          </If>
        </Section>
      </If>
      <Section title="Conversation">
        <If when={!cells}>
          <SegmentedRow label="Conversation background" options={[{ id: "plain", label: "Plain" }, { id: "gradient", label: "Gradient" }]} value={look().conversationBackground} onChange={(conversationBackground) => setLook({ conversationBackground })} />
        </If>
        <MenuRow label="Tool activity" detail={activityModes.find(({ id }) => id === display().activity)?.detail} options={activityModes} value={display().activity} onChange={(activity) => setDisplay({ activity })} />
        <If when={display().activity === "full"}>
          <SwitchRow label="Show steps opened" detail="A turn's commands, edits and searches, instead of a summary." checked={display().expandTools} onChange={(expandTools) => setDisplay({ expandTools })} />
          <SwitchRow label="Show reasoning" detail="The agent's thinking, among its work." checked={display().showReasoning} onChange={(showReasoning) => setDisplay({ showReasoning })} />
        </If>
        <SwitchRow label="Wrap long lines" detail="In diffs and files, rather than scrolling sideways." checked={display().wrapLines} onChange={(wrapLines) => setDisplay({ wrapLines })} />
        <SegmentedRow
          label="Diff layout"
          detail="Split where the panel is wide enough."
          options={[
            { id: "unified", label: "Unified" },
            { id: "split", label: "Split" },
          ]}
          value={display().diffLayout}
          onChange={(diffLayout) => setDisplay({ diffLayout })}
        />
      </Section>
      <Section title="Sidebar">
        <SegmentedRow
          label="Session times"
          detail={times[display().times]}
          options={[
            { id: "relative", label: "Ago" },
            { id: "absolute", label: "Time" },
            { id: "off", label: "Off" },
          ]}
          value={display().times}
          onChange={(times) => setDisplay({ times })}
        />
      </Section>
    </>
  );
}
