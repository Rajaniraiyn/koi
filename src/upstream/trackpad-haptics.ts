// NSH workaround: no desktop haptics, `Haptics` is the phones' only.
// Ledger: "No desktop haptics: `Haptics` is the phones' only (macOS trackpad, Windows input haptics)" (nsh-upstream.md).
// Upstream: #5400, closed by PR #5463, merged 2026-12-10 (the macOS trackpad only; no Windows): drop on the first NSH
// release that includes #5463. Delete this file, the `trackpad` effect and its cues in `ui/feedback.ts`, and (with
// `system-click.ts`, if that is gone too) ext/koi-feedback and its `nsh.json` entry.
import { SystemFeedback, type TrackpadPattern } from "koi-feedback";

export type { TrackpadPattern };

/**
 * Plays a trackpad haptic under the finger, as the frame draws, when the trackpad has them and the user did not turn
 * them off (macOS, `NSHapticFeedbackManager` through koi-feedback); nothing elsewhere.
 */
export const playTrackpadHaptic = (pattern: TrackpadPattern) => SystemFeedback.trackpad(pattern);
