// How a semantic icon (`ui/icon.ts`) becomes the drawing every OS shows: an SVG `data:` URI in currentColor, a plain
// string wherever it travels (`Icon`, a menu item's image, a tab bar's SVG). What else an icon carries (its SF Symbol,
// its terminal character) is looked up from that string, so no call site pairs them by hand.

/** One meaning's drawings. */
export interface Drawings {
  /** The SF Symbol of that meaning, for what Apple's frameworks draw themselves: iOS's tab bar, bar buttons and system
   * menus (`symbolOf`). Apple's license lets only its frameworks draw them. */
  sf?: string;
  /** Lucide's drawing, what every OS shows. */
  lucide: string;
  /** What a terminal shows instead (`glyph`); without one a terminal shows nothing. */
  cell?: string;
}

const drawn = new Map<string, Drawings>();

/** The drawing for `drawings`, remembered so its SF Symbol and character can be found from it. */
export const draw = (drawings: Drawings): string => {
  drawn.set(drawings.lucide, drawings);
  return drawings.lucide;
};

/** The drawings of the icon drawn as `drawing` (the preview's rows); undefined for a drawing that is no semantic
 * icon's (a brand mark, a harness's letter). */
export const drawingsOf = (drawing: string): Drawings | undefined => drawn.get(drawing);

/** The SF Symbol for an icon, for the surfaces Apple's frameworks draw (`Action.icon` to `MenuButtonItem.icon`,
 * `headerRightItems`, `TabBar`'s `Icon`); undefined where it has none, and those surfaces draw the SVG or nothing. */
export const symbolOf = (drawing?: string): string | undefined => (drawing === undefined ? undefined : drawn.get(drawing)?.sf);

/** A terminal's character for an icon, undefined when it has none. */
export const cellOf = (drawing: string): string | undefined => drawn.get(drawing)?.cell;
