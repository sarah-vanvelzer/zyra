import { Easing } from 'react-native-reanimated';

// Shared "damped, no overshoot" motion preset — the whole app should feel
// calm, not bouncy or springy. Use this (withTiming) instead of withSpring
// for any settle/snap animation.
export const SETTLE_DURATION = 240;
export const SETTLE_EASING = Easing.out(Easing.cubic);

// Slower than SETTLE_DURATION on purpose — this is for a dot drifting to a
// new position within its radius band (e.g. a neighbor's rank shift bumped
// it), which should read as intentional, gradual movement rather than a
// gesture-settle snap. Same easing curve for visual consistency.
export const DRIFT_REPOSITION_DURATION = 400;

// Quicker than SETTLE_DURATION — this is for the label/dot opacity crossfade
// snapping to whichever end state (fully labeled or fully dots-only) is
// closer once a pinch gesture releases, so it never freezes at an
// intermediate opacity. Short enough to read as a settle, not a lingering
// fade.
export const LABEL_FADE_SNAP_DURATION = 180;
