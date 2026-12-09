// How a semantic icon (`ui/icon.ts`) becomes the drawing this OS shows. Each names its drawing in every set Koi draws
// from; the OS's convention (`conventions.icons`) picks one at startup, so an icon is a plain string (an SVG `data:`
// URI in currentColor) wherever it travels: `Icon`, a menu item's image, a tab bar's SVG. What else an icon carries
// (its SF Symbol, its terminal character, its selected drawing) is looked up from that string, so no call site pairs
// them by hand.
import { conventions } from "../../lib/traits";

/** One meaning's drawings. The sets keep their own keylines and weights: Fluent's 1/20 lines beside Segoe UI Variable,
 * Material's 1.8/24 beside Roboto, Lucide's 2/24 strokes elsewhere. */
export interface Drawings {
  /** The SF Symbol of that meaning, for what Apple's frameworks draw themselves: iOS's tab bar, bar buttons and system
   * menus (`symbolOf`). Apple's license lets only its frameworks draw them. */
  sf?: string;
  /** Material Symbols Rounded, optical size 20 (Android). */
  material?: string;
  /** Fluent System Icons Regular, 20 (Windows). */
  fluent?: string;
  /** Lucide: macOS's and iOS's own views, Linux, the web, and any set above that has no such drawing. */
  lucide: string;
  /** What a terminal shows instead (`glyph`); without one a terminal shows nothing. */
  cell?: string;
  /** For a meaning whose control can be selected (a page in a navigation list, a toggle that is on), the set's drawing
   * while it is: Material 3's filled symbol. A set without one keeps its drawing, as its OS's own apps do. */
  selected?: Partial<Record<typeof conventions.icons, string>>;
}

const drawn = new Map<string, Drawings>();

/** The drawing this OS shows for `drawings`, remembered so its SF Symbol and character can be found from it. */
export const draw = (drawings: Drawings): string => {
  const drawing = drawings[conventions.icons] ?? drawings.lucide;
  drawn.set(drawing, drawings);
  return drawing;
};

/** The drawing an icon shows while its control is selected (`Icon`'s `selected`): its set's selected drawing where the
 * meaning has one, else the drawing itself. */
export const selectedOf = (drawing: string): string => drawn.get(drawing)?.selected?.[conventions.icons] ?? drawing;

/** Every set's drawing of the icon this OS draws as `drawing` (the preview's columns); undefined for a drawing that is
 * no semantic icon's (a brand mark, a harness's letter). */
export const drawingsOf = (drawing: string): Drawings | undefined => drawn.get(drawing);

/** The SF Symbol for an icon, for the surfaces Apple's frameworks draw (`Action.icon` to `MenuButtonItem.icon`,
 * `headerRightItems`, `TabBar`'s `Icon`); undefined where it has none, and those surfaces draw the SVG or nothing. */
export const symbolOf = (drawing?: string): string | undefined => (drawing === undefined ? undefined : drawn.get(drawing)?.sf);

/** A terminal's character for an icon, undefined when it has none. */
export const cellOf = (drawing: string): string | undefined => drawn.get(drawing)?.cell;
