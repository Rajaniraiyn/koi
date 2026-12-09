// What the system asks of Koi's look beyond its scheme (`koi-appearance`, which nsh does not report): the user's accent,
// and requests for more contrast and less transparency, followed live as the user changes them. Until the module
// answers, and where the OS has none of them, nothing is asked: Koi's own accent and palette stand.
import { computed, resource } from "nsh";
import { type SystemLook, SystemAppearance } from "koi-appearance";

export type { SystemLook };

const none: SystemLook = { contrast: false, reduceTransparency: false };
const asked = SystemAppearance.look();
const followed = resource(() => asked);

/** Read in a binding: the theme is set again as it changes. */
export const systemLook = computed(() => followed()?.() ?? none);

/** Settles once the system has answered, or after `patience` ms where it is slow (a desktop portal): the app mounts
 * then (`app.tsx`), so its first frame already wears the system's accent rather than Koi's own changing to it under
 * the user's eyes. Until then the window shows its launch background (nsh.json's `launchScreen`). */
const patience = 150;
export const systemAnswered: Promise<void> = Promise.race([
  asked.then(() => undefined, () => undefined),
  new Promise<void>((settle) => setTimeout(settle, patience)),
]);
