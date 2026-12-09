export type Mode = "light" | "dark";
export type Pair = Record<Mode, string>;
type Accent = { id: string; label: string; color: Pair };

/** Koi's own accents, the base each scheme's is fitted from (`color.ts`); the first, orange, is Koi's where the system
 * has none. Their labels are white or their darkest shade, whichever holds (`inkOn`). */
export const accents: Accent[] = [
  { id: "orange", label: "Orange", color: { light: "#ea580c", dark: "#f97316" } },
  { id: "blue", label: "Blue", color: { light: "#2563eb", dark: "#3b82f6" } },
  { id: "violet", label: "Violet", color: { light: "#7c3aed", dark: "#8b5cf6" } },
  { id: "green", label: "Green", color: { light: "#16a34a", dark: "#22c55e" } },
  { id: "rose", label: "Rose", color: { light: "#e11d48", dark: "#f43f5e" } },
  { id: "graphite", label: "Graphite", color: { light: "#3f3f46", dark: "#d4d4d8" } },
];
/** The picker's choices: the system's accent first, the default, which follows the OS's as it changes. */
export const systemAccent = "system";
export const accentChoices = [systemAccent, ...accents.map((accent) => accent.id)];
/** The accent `id` names, `system` its colors as the OS shades them for each scheme (`theme/system.ts`): Koi's first
 * where the OS has none. */
export const accentOf = (id: string, system?: Pair): Accent =>
  id === systemAccent ? { id, label: "System", color: system ?? accents[0].color } : (accents.find((accent) => accent.id === id) ?? accents[0]);

type Neutrals = Record<
  "background" | "foreground" | "card" | "popover" | "muted" | "muted-foreground" | "faint" | "accent" | "border" | "line" | "input" | "field" | "raised" | "sidebar" | "sidebar-border",
  string
>;
export type Palette = { id: string; label: string; detail: string; light?: Neutrals; dark?: Neutrals };

/** The first, Koi, sets no neutrals: theme.json's apply. Each keeps its text readable on its surfaces (settings.test.tsx). */
export const palettes: Palette[] = [
  { id: "koi", label: "Koi", detail: "Neutral grays." },
  {
    id: "slate",
    label: "Slate",
    detail: "Cool blue-grays.",
    light: {
      background: "#fbfcfd",
      foreground: "#1b2430",
      card: "#ffffff",
      popover: "#ffffff",
      muted: "#f0f3f7",
      "muted-foreground": "#556171",
      faint: "#7d8898",
      accent: "#e8ecf1",
      border: "#dde3ea",
      line: "#e5e9ef",
      input: "#cbd3dd",
      field: "#ffffff",
      raised: "#edf1f5",
      sidebar: "#f2f5f8",
      "sidebar-border": "#dfe4ea",
    },
    dark: {
      background: "#13171d",
      foreground: "#e4e9f0",
      card: "#1a1f26",
      popover: "#1e242c",
      muted: "#20262e",
      "muted-foreground": "#9aa6b5",
      faint: "#768294",
      accent: "#27303a",
      border: "#2b333d",
      line: "#252c35",
      input: "#37414d",
      field: "#1a1f26",
      raised: "#242b34",
      sidebar: "#171b21",
      "sidebar-border": "#242b34",
    },
  },
  {
    id: "sand",
    label: "Sand",
    detail: "Warm paper.",
    light: {
      background: "#fbf9f5",
      foreground: "#262320",
      card: "#fffefb",
      popover: "#fffefb",
      muted: "#f2eee7",
      "muted-foreground": "#675f55",
      faint: "#8c8478",
      accent: "#ebe6dd",
      border: "#e2dcd1",
      line: "#e9e4da",
      input: "#d2cbbe",
      field: "#fffefb",
      raised: "#f1ede5",
      sidebar: "#f4f0e9",
      "sidebar-border": "#e3ddd2",
    },
    dark: {
      background: "#1a1816",
      foreground: "#ece6dc",
      card: "#221f1c",
      popover: "#26231f",
      muted: "#282521",
      "muted-foreground": "#a9a194",
      faint: "#837b70",
      accent: "#302c27",
      border: "#34302a",
      line: "#2d2a25",
      input: "#403b34",
      field: "#221f1c",
      raised: "#2b2824",
      sidebar: "#1e1c19",
      "sidebar-border": "#2b2824",
    },
  },
  {
    id: "contrast",
    label: "High contrast",
    detail: "Strongest text and lines.",
    light: {
      background: "#ffffff",
      foreground: "#000000",
      card: "#ffffff",
      popover: "#ffffff",
      muted: "#efefef",
      "muted-foreground": "#383838",
      faint: "#595959",
      accent: "#e6e6e6",
      border: "#8c8c8c",
      line: "#b3b3b3",
      input: "#737373",
      field: "#ffffff",
      raised: "#ececec",
      sidebar: "#f5f5f5",
      "sidebar-border": "#8c8c8c",
    },
    dark: {
      background: "#000000",
      foreground: "#ffffff",
      card: "#0c0c0c",
      popover: "#121212",
      muted: "#171717",
      "muted-foreground": "#cccccc",
      faint: "#a3a3a3",
      accent: "#202020",
      border: "#6e6e6e",
      line: "#404040",
      input: "#7d7d7d",
      field: "#0c0c0c",
      raised: "#1a1a1a",
      sidebar: "#000000",
      "sidebar-border": "#4d4d4d",
    },
  },
];
export const paletteOf = (id: string) => palettes.find((palette) => palette.id === id) ?? palettes[0];
