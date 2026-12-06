// The type roles as classes: each a size and its line height from the theme's role tokens (`src/settings/tokens.ts`),
// which the OS family sets (the desktops' 14-point body, iOS's 17, Android's 16) and the user's text size scales.
// Features name a role, never a size: `<Text class={`${type.body} text-foreground`}>`.
// nsh makes no bare utility of a token (`text-body` is unknown), so each role spells its variables, literally, as the
// bundler reads classes; a line height token must be a length (a unitless multiple would read as points).
import type { TypeRole } from "../settings/tokens";

export const type: Record<TypeRole, string> & { prose: string; code: string } = {
  /** Reading text: rows, fields, chrome. */
  body: "text-(length:--text-body) leading-(--leading-body)",
  /** Controls' labels: buttons, menu items, segments. */
  label: "text-(length:--text-label) leading-(--leading-label)",
  /** Secondary text: details, times, captions, section labels. */
  meta: "text-(length:--text-meta) leading-(--leading-meta)",
  /** A bar's or panel's title. */
  title: "text-(length:--text-title) leading-(--leading-title)",
  /** A page's or dialog's heading. */
  headline: "text-(length:--text-headline) leading-(--leading-headline)",
  /** The one large line of an empty page. */
  display: "text-(length:--text-display) leading-(--leading-display)",
  /** A reply's text at the size Appearance sets; its leading is `preferences.proseLeading()`, a multiple. */
  prose: "text-(length:--text-prose)",
  /** Code at the size Appearance sets. */
  code: "text-(length:--text-code)",
};
