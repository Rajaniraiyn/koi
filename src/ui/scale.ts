import { token } from "nsh";
import { touch } from "../lib/platform";

export const control = touch ? "h-(--control-touch) min-w-(--control-touch)" : "h-(--control) min-w-(--control)";
export const controlHeight = touch ? "min-h-(--control-touch)" : "min-h-(--control)";
export const small = touch ? "h-(--control-sm-touch)" : "h-(--control-sm)";
export const smallHeight = touch ? "min-h-(--control-sm-touch)" : "min-h-(--control-sm)";
export const tiny = "h-(--control-xs) min-w-(--control-xs)";

/** Icon sizes in points. */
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
