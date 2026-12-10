// NSH workaround: NSH presses never play Android's system touch sound.
// Ledger: "Android: NSH presses never play the system touch sound" (nsh-upstream.md). Upstream: #5389, closed by PR #5450,
// merged 2026-12-10: drop on the first NSH release that includes #5450. Delete this file, the `click` effect and its
// cues in `ui/feedback.ts`, and (with `trackpad-haptics.ts`, if that is gone too) ext/koi-feedback and its `nsh.json` entry.
import { SystemFeedback } from "koi-feedback";

/** Plays the system's click, as a pressed button does, when the user's Touch sounds setting is on (Android); nothing elsewhere. */
export const playSystemClick = () => SystemFeedback.click();
