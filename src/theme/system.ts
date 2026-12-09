// What the system asks of Koi's look beyond its scheme (`koi-appearance`, which nsh does not report): the user's accent,
// and requests for more contrast and less transparency, followed live as the user changes them. Until the module
// answers, and where the OS has none of them, nothing is asked: Koi's own accent and palette stand.
import { computed, resource } from "nsh";
import { type SystemLook, SystemAppearance } from "koi-appearance";

export type { SystemLook };

const none: SystemLook = { contrast: false, reduceTransparency: false };
const followed = resource(() => SystemAppearance.look());

/** Read in a binding: the theme is set again as it changes. */
export const systemLook = computed(() => followed()?.() ?? none);
