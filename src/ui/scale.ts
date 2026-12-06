// The app's size scale, from the theme's tokens (theme.json): control heights,
// a pointer's or a finger's, and icon sizes. Components name these rather than
// numbers of their own.
import { token } from "nsh";
import { touch } from "../lib/platform";

/** Control heights, as height classes: buttons, fields, rows (`control`), a sidebar's group label (`small`), an icon inside a row (`tiny`). */
export const control = touch ? "h-(--control-touch) min-w-(--control-touch)" : "h-(--control) min-w-(--control)";
export const controlHeight = touch ? "min-h-(--control-touch)" : "min-h-(--control)";
export const small = touch ? "h-(--control-sm-touch)" : "h-(--control-sm)";
/** A small row's least height (a timeline's tool call), growing with large text rather than clipping it. */
export const smallHeight = touch ? "min-h-(--control-sm-touch)" : "min-h-(--control-sm)";
export const tiny = "h-(--control-xs) min-w-(--control-xs)";

/** Icon sizes in points: beside a label or in a control (`base`), in a row's text (`small`), a chevron or a mark (`tiny`). */
export const iconSize = {
  get base() {
    return token("icon");
  },
  get small() {
    return token("icon-sm");
  },
  get tiny() {
    return token("icon-xs");
  },
};
