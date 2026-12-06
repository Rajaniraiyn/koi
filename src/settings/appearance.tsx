// Appearance: a live sample of a turn; the scheme, drawn small in each scheme's own colors, the palette and the
// accent; text and code sizes, the code font; density, pane, corners and width; what the conversation and the
// sidebar show. Each platform lists only what it can honour (`typeChoices`, `densityChoices`, `paneChoices`,
// `codeFonts`): a terminal draws in its cells, a phone keeps its touch targets and its one column.
import { colorScheme, platform, Text, View } from "nsh";
import { ColorPicker, ColorSwatch, TextView } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, ChevronDown, ChevronRight, Moon, RotateCcw, Sun, SunMoon } from "nsh-icon-lucide";
import base from "../../theme.json";
import { phone, touch } from "../lib/platform";
import { Button } from "../ui/button";
import { focusRing } from "../ui/states";
import { iconSize } from "../ui/scale";
import { accentOf, accents, type Mode, paletteOf, type Palette, palettes } from "./palettes";
import { ChoiceRow, MenuRow, Row, Section, SwitchRow, Tiles } from "./parts";
import {
  codeFonts,
  codeSizes,
  densityChoices,
  display,
  look,
  paneChoices,
  proseLeading,
  proseSizes,
  resetLook,
  type Scheme,
  setDisplay,
  setLook,
  typeChoices,
} from "./preferences";

const schemes: { id: Scheme; label: string; icon: string }[] = [
  { id: "system", label: "System", icon: SunMoon },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

/** A palette's token in `mode`, over theme.json's, its `var(--…)` references followed. */
function tokenOf(palette: Palette, mode: Mode, name: string) {
  const vars: Record<string, string> = { ...base.cssVars[mode], ...palette[mode] };
  let value = vars[name];
  while (value?.startsWith("var(--")) value = vars[value.slice(6, -1)];
  return value;
}

/** Koi drawn small in `mode`'s own colors and the chosen palette's: the sidebar, a prompt, the agent's lines, the composer with its send button. */
function Miniature(props: { mode: Mode; side?: "left" | "right" }) {
  const color = (name: string) => tokenOf(paletteOf(look().palette), props.mode, name);
  const fill = (name: string) => ({ backgroundColor: color(name) });
  return (
    <View class={`absolute inset-y-0 ${props.side === "right" ? "right-0" : "left-0"} w-28 flex-row`} style={fill("background")}>
      <View class="w-8 gap-1 border-r p-1.5" style={{ ...fill("sidebar"), borderColor: color("sidebar-border") }}>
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
        <View class="h-4.5 flex-row items-center justify-end rounded-sm border px-0.5" style={{ ...fill("card"), borderColor: color("border") }}>
          <View class="size-3 rounded-full" style={{ backgroundColor: accentOf(look().accent).color[props.mode] }} />
        </View>
      </View>
    </View>
  );
}

/** A scheme in small; System is half of each. */
function SchemePreview(props: { scheme: Scheme }) {
  return (
    <View class="overflow-hidden rounded-md border border-border">
      <View class="relative h-18 w-28 flex-row overflow-hidden">
        <If when={props.scheme === "system"} else={<Miniature mode={props.scheme === "dark" ? "dark" : "light"} />}>
          <View class="relative w-14 overflow-hidden">
            <Miniature mode="light" />
          </View>
          <View class="relative w-14 overflow-hidden">
            <Miniature mode="dark" side="right" />
          </View>
        </If>
      </View>
    </View>
  );
}

/** A palette in the scheme shown: its page and sidebar, its text in its three strengths. */
function PaletteSwatch(props: { palette: Palette }) {
  const color = (name: string) => tokenOf(props.palette, colorScheme(), name);
  return (
    <View class="h-9 w-14 flex-row overflow-hidden rounded-md border" style={{ backgroundColor: color("background"), borderColor: color("border") }}>
      <View class="w-3.5 border-r" style={{ backgroundColor: color("sidebar"), borderColor: color("sidebar-border") }} />
      <View class="flex-1 justify-center gap-1 px-1.5">
        <View class="h-1 w-6 rounded-full" style={{ backgroundColor: color("foreground") }} />
        <View class="h-1 w-5 rounded-full" style={{ backgroundColor: color("muted-foreground") }} />
        <View class="h-1 w-3 rounded-full" style={{ backgroundColor: color("faint") }} />
      </View>
    </View>
  );
}

/**
 * Replies as the conversation shows them, at the chosen sizes (`text-prose`, `text-code`), line height
 * (`proseLeading`) and code font: what the conversation's Markdown names, so the sample is the real thing.
 */
const sampleProse = () => ({
  root: `gap-2.5 text-(length:--text-prose) ${proseLeading()} text-foreground`,
  code: "rounded-sm bg-muted px-1 py-px font-mono text-(length:--text-code)",
  codeBlock: "overflow-hidden rounded-(--radius) border border-line bg-card",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
});
const sampleReply = [
  "The test reads `config.json` from the folder it runs in. Resolve it from the test's own file:",
  "```ts\nconst config = new URL(\"./config.json\", import.meta.url);\nexpect(await read(config)).toMatchObject({ retries: 3 });\n```",
].join("\n\n");

/** A turn in small: a prompt in its bubble, a tool call, the reply with code, in the theme and sizes chosen. */
function Sample() {
  return (
    <View accessibilityLabel="Preview" class="gap-3 bg-background p-4">
      <View class="items-end">
        <View class="max-w-[85%] rounded-(--radius-pane) bg-secondary px-4 py-2.5">
          <Text class={`text-(length:--text-prose) ${proseLeading()} text-secondary-foreground`}>Why does the config test fail in CI?</Text>
        </View>
      </View>
      <View class="flex-row items-center gap-1.5">
        <Icon icon={display().expandTools ? ChevronDown : ChevronRight} size={iconSize.small} class="text-muted-foreground" />
        <Text class="text-sm text-muted-foreground">Ran bun test config</Text>
      </View>
      <TextView markdown={sampleReply} classes={sampleProse()} codeBlockScrollbar={false} />
    </View>
  );
}

/** Where each system sets its text size, which every text in Koi follows; macOS has none for apps. */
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
  return (
    <>
      <Section title="Preview" action={<Button variant="ghost" icon={RotateCcw} label="Reset" accessibilityLabel="Reset appearance" onPress={resetLook} />}>
        <View class="overflow-hidden rounded-(--radius)">
          <Sample />
        </View>
      </Section>
      <Section title="Theme" detail={look().scheme === "system" ? "Follows your system's appearance." : undefined}>
        <View class="p-4">
          <Tiles label="Theme" gap="gap-4" of={schemes} value={look().scheme} onChange={(id) => setLook({ scheme: id })} icon={(scheme) => scheme.icon} picture={(each) => <SchemePreview scheme={each().id} />} />
        </View>
        <Row stacked label="Palette" detail={paletteOf(look().palette).detail}>
          <Tiles label="Palette" of={palettes} value={look().palette} onChange={(palette) => setLook({ palette })} picture={(each) => <PaletteSwatch palette={each()} />} />
        </Row>
        <Row label="Accent" detail={`${accentOf(look().accent).label}: buttons, selection and focus rings.`}>
          <ColorPicker value={accentOf(look().accent).color[colorScheme()]} class="flex-row flex-wrap justify-end gap-2">
            <Each of={accents}>
              {(each) => (
                <ColorSwatch
                  color={each().color[colorScheme()]}
                  accessibilityLabel={each().label}
                  onPress={() => setLook({ accent: each().id })}
                  class={`group ${touch ? "size-8" : "size-6"} items-center justify-center rounded-full border border-border ${focusRing}`}
                >
                  <View class="opacity-0 group-selected:opacity-100">
                    {/* Only the chosen accent shows its check, and it is the theme's primary now. */}
                    <Icon icon={Check} size={iconSize.small} class="text-primary-foreground" />
                  </View>
                </ColorSwatch>
              )}
            </Each>
          </ColorPicker>
        </Row>
      </Section>
      <If when={typeChoices}>
        <Section title="Text" detail={systemTextSize[platform.os] ? `Sizes grow with your system's text size (${systemTextSize[platform.os]}).` : undefined}>
          <MenuRow label="Reply text size" detail="The conversation's text." options={points(proseSizes)} value={String(look().proseSize)} onChange={(size) => setLook({ proseSize: Number(size) })} />
          <ChoiceRow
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
          <If when={densityChoices}>
            <ChoiceRow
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
          <If when={paneChoices}>
            <ChoiceRow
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
          <ChoiceRow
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
          <If when={paneChoices}>
            <ChoiceRow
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
        <SwitchRow label="Show tool calls opened" detail="A turn's commands, edits and searches, with their output." checked={display().expandTools} onChange={(expandTools) => setDisplay({ expandTools })} />
        <SwitchRow label="Show reasoning" detail="The agent's thinking, among its work." checked={display().showReasoning} onChange={(showReasoning) => setDisplay({ showReasoning })} />
        <SwitchRow label="Wrap long lines" detail="In diffs and files, rather than scrolling sideways." checked={display().wrapLines} onChange={(wrapLines) => setDisplay({ wrapLines })} />
        {/* Phones show one column. */}
        <If when={!phone}>
          <ChoiceRow
            label="Diff layout"
            detail="Split where the panel is wide enough."
            options={[
              { id: "unified", label: "Unified" },
              { id: "split", label: "Split" },
            ]}
            value={display().diffLayout}
            onChange={(diffLayout) => setDisplay({ diffLayout })}
          />
        </If>
      </Section>
      <Section title="Sidebar">
        <ChoiceRow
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
