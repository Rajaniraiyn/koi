//! macOS: `NSHapticFeedbackManager`'s default performer, unless the user turned Force Click and haptic feedback off
//! (`com.apple.trackpad.forceClick` in the global domain; unset is on). Read at each play, so a change in System
//! Settings counts at once.

use objc2_app_kit::{NSHapticFeedbackManager, NSHapticFeedbackPattern, NSHapticFeedbackPerformanceTime, NSHapticFeedbackPerformer};
use objc2_foundation::{NSUserDefaults, ns_string};

use crate::TrackpadPattern;

pub(crate) fn click() {}

pub(crate) fn trackpad(pattern: TrackpadPattern) {
    let defaults = NSUserDefaults::standardUserDefaults();
    let key = ns_string!("com.apple.trackpad.forceClick");
    if defaults.objectForKey(key).is_some() && !defaults.boolForKey(key) {
        return;
    }
    let pattern = match pattern {
        TrackpadPattern::Generic => NSHapticFeedbackPattern::Generic,
        TrackpadPattern::Alignment => NSHapticFeedbackPattern::Alignment,
        TrackpadPattern::LevelChange => NSHapticFeedbackPattern::LevelChange,
    };
    // With the frame that shows the change, as AppKit's controls time theirs.
    NSHapticFeedbackManager::defaultPerformer().performFeedbackPattern_performanceTime(pattern, NSHapticFeedbackPerformanceTime::DrawCompleted);
}
