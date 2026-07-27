import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import CheckIcon from '@/assets/icons/Check.svg';
import DownArrowIcon from '@/assets/icons/Down Arrow.svg';
import UpArrowIcon from '@/assets/icons/Up Arrow.svg';
import { formatDate } from '@/lib/dates';
import { boostItem, completeItem, lowerItem } from '@/lib/drift';
import { SETTLE_DURATION, SETTLE_EASING } from '@/lib/motion';
import { actionLineForEvent, reasonLineForEvent } from '@/lib/reasons';
import { upsertItem } from '@/lib/storage';
import type { InitialWeight, Item } from '@/lib/types';
import { colors, fonts, spacing } from '@/theme';

const ATTENTION_LEVELS: InitialWeight[] = ['LOW', 'MEDIUM', 'HIGH'];
const MAX_RECENT_ACTIVITY = 3;
// A short title (roughly "ADDING A TEST ITEM" length) fits on one line at
// the base size and stays there. Past this length it's going to wrap to
// 2-3 lines regardless, so one size tier down keeps it from feeling
// oversized/heavy — a simple length-based step, not full auto-fit.
const LONG_TITLE_THRESHOLD = 24;

interface ItemDetailSheetProps {
  item: Item;
  // Called only after the close animation (X, swipe-past-threshold, or
  // Completed) actually finishes — the parent unmounts this component in
  // response, so it should never fire mid-animation.
  onClose: () => void;
  // Boost/Lower persist via upsertItem here, then call this so the parent's
  // items list (and this same open item) reflect the change immediately —
  // the whole reason this is a live overlay over Home rather than a route is
  // so that update is visible through the sheet the instant it's dragged
  // away, not after a separate re-fetch.
  onItemChange: (updated: Item) => void;
  onItemRemoved: (id: string) => void;
}

// Rendered as an overlay directly inside Home (see ItemDetailOverlay), on
// top of the same, still-mounted Radar/DriftingUp content — not a separate
// navigation route. That's what makes the swipe-to-dismiss drag genuinely
// reveal the live Home screen underneath (identical pan/zoom state, no
// placeholder, no re-fetch) rather than an approximation.
export default function ItemDetailSheet({ item, onClose, onItemChange, onItemRemoved }: ItemDetailSheetProps) {
  const [now, setNow] = useState(() => new Date());

  // DriftEvent.timestamp is a fixed ISO string, set once at creation — the
  // "Today" / "1 day ago" label below it is derived fresh from
  // timestamp-vs-`now` on every render (see actionLineForEvent), never
  // cached as a string. But nothing else here forces a re-render purely from
  // wall-clock time passing, so without this a label would go stale while
  // this sheet stays open across a day boundary. A one-minute tick is far
  // coarser than the day-level granularity these labels actually change at,
  // but cheap and keeps them honest.
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(interval);
  }, []);

  // Boost/Lower bump userWeight and append a DriftEvent (see lib/drift.ts);
  // onItemChange syncs that into the parent's items list (and this same open
  // item) immediately, before the persist even resolves, so the Activity
  // list/Attention Level and the live Radar behind this sheet both reflect
  // it right away.
  async function applyUpdate(updater: (current: Item) => Item) {
    const updated = updater(item);
    onItemChange(updated);
    await upsertItem(updated);
  }

  // A single translateY on the outer sheet wrapper (see sheetAnimatedStyle)
  // drives every open/close motion — entrance, X-tap close, and swipe close
  // all animate this one value, so the sheet always moves as one rigid unit
  // with no internal element ever animating independently.
  const { height: windowHeight } = useWindowDimensions();
  const translateY = useSharedValue(windowHeight);
  const DISMISS_DISTANCE_THRESHOLD = 90;
  const DISMISS_VELOCITY_THRESHOLD = 800;

  // Slides the rest of the way off-screen and only tells the parent to
  // unmount once that finishes — never snaps back to the resting position
  // first (that would flash/jump right before removal). Shared by the X
  // button (called directly from a plain JS onPress), a swipe past the
  // dismiss threshold (called from inside the gesture's onEnd worklet, on
  // the UI thread), and Completed — tagged 'worklet' so every call site is
  // valid, not just one, and so all three close exactly the same way.
  function closeSheet() {
    'worklet';
    translateY.value = withTiming(windowHeight, { duration: SETTLE_DURATION, easing: SETTLE_EASING }, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  }

  async function handleComplete() {
    await upsertItem(completeItem(item));
    // Drops the dot from the live Radar behind this sheet immediately, while
    // the sheet itself is still visibly sliding away — by the time it's
    // gone, the reveal underneath is already showing the item's removal.
    onItemRemoved(item.id);
    closeSheet();
  }

  // Entrance: slides up from off-screen to resting on mount. No data to wait
  // on here — item arrives ready as a prop — so this is a plain one-shot
  // mount effect, not gated on anything becoming available.
  useEffect(() => {
    translateY.value = withTiming(0, { duration: SETTLE_DURATION, easing: SETTLE_EASING });
  }, []);

  const dismissPanGesture = Gesture.Pan()
    .onUpdate((event) => {
      // Only downward drag moves the sheet — the header zone isn't
      // scrollable, so there's nothing to reveal by dragging up.
      translateY.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      const shouldDismiss =
        translateY.value > DISMISS_DISTANCE_THRESHOLD || event.velocityY > DISMISS_VELOCITY_THRESHOLD;
      if (shouldDismiss) {
        closeSheet();
      } else {
        translateY.value = withTiming(0, { duration: SETTLE_DURATION, easing: SETTLE_EASING });
      }
    });

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const history = [...item.driftHistory].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  const recentHistory = history.slice(0, MAX_RECENT_ACTIVITY);

  return (
    <View style={styles.backdrop}>
      <Animated.View style={[styles.sheet, sheetAnimatedStyle]}>
        <SafeAreaView edges={['bottom']} style={styles.sheetInner}>
          {/* Non-scrolling gesture zone: just the X button's row, at the very
              top of the sheet — matches the Design Refinements Log's "no
              visible drag handle" call, so dismiss is discoverable purely by
              dragging this existing header, not a new UI element. Title
              onward all scrolls together as normal content below (see
              ScrollView), not pinned. */}
          <GestureDetector gesture={dismissPanGesture}>
            <View style={styles.header}>
              <Pressable onPress={closeSheet} hitSlop={8}>
                <Ionicons name="close" size={26} color={colors.muted} />
              </Pressable>
            </View>
          </GestureDetector>

          <ScrollView style={styles.scrollArea} contentContainerStyle={styles.content}>
            <Text style={[styles.title, item.text.length > LONG_TITLE_THRESHOLD && styles.titleLong]}>
              {item.text}
            </Text>

            <Text style={styles.sectionLabel}>Attention Level</Text>
            <View style={styles.segmentedControl}>
              {ATTENTION_LEVELS.map((level, index) => {
                const isSelected = level === item.initialWeight;
                return (
                  <View
                    key={level}
                    style={[styles.segment, index > 0 && styles.segmentBorder, isSelected && styles.segmentSelected]}
                  >
                    <Text style={[styles.segmentText, isSelected && styles.segmentTextSelected]}>{level}</Text>
                  </View>
                );
              })}
            </View>

            {item.deadline && (
              <>
                <Text style={styles.sectionLabel}>Deadline</Text>
                <Text style={styles.deadlineValue}>{formatDate(new Date(item.deadline))}</Text>
              </>
            )}

            <Text style={styles.sectionLabel}>Activity</Text>
            {history.length === 0 ? (
              <Text style={styles.emptyActivity}>No activity yet.</Text>
            ) : (
              <View style={styles.activityCard}>
                <View style={styles.activityListZone}>
                  {/* One continuous stroke from the first dot's center to the
                      last dot's center — top/bottom (not top+height) so it
                      spans exactly that distance regardless of how tall the
                      rows between them are, no measurement needed. Rendered
                      before the rows so dots (opaque white fill) paint over it
                      at each crossing, reading as "passing behind" them. */}
                  {recentHistory.length > 1 && <View style={styles.timelineConnector} />}
                  {recentHistory.map((event, index) => (
                    <View
                      key={event.timestamp + index}
                      style={[styles.timelineRow, index < recentHistory.length - 1 && styles.timelineRowSpaced]}
                    >
                      <View style={styles.timelineMarkerColumn}>
                        <View style={styles.timelineDot} />
                      </View>
                      <View style={styles.timelineTextColumn}>
                        <Text style={styles.timelineAction}>{actionLineForEvent(event, now)}</Text>
                        <Text style={styles.timelineReason}>{reasonLineForEvent(event)}</Text>
                      </View>
                    </View>
                  ))}
                </View>
                <View style={styles.activityDivider} />
                {/* Decorative for MVP — no navigation wired up. */}
                <View style={styles.activityFooterZone}>
                  <View style={styles.viewHistoryRow}>
                    <Text style={styles.viewHistoryText}>View full drift history</Text>
                    <Ionicons name="chevron-forward" size={18} color={colors.black} />
                  </View>
                </View>
              </View>
            )}

            <View style={styles.actionsRow}>
              <View style={styles.actionButtonWrap}>
                <Pressable style={styles.actionButton} onPress={() => applyUpdate(boostItem)}>
                  <UpArrowIcon width={20} height={32} />
                </Pressable>
                <Text style={styles.actionLabel}>Boost</Text>
                <Text style={styles.actionCaption}>Show more</Text>
              </View>
              <View style={styles.actionButtonWrap}>
                <Pressable style={styles.actionButton} onPress={() => applyUpdate(lowerItem)}>
                  <DownArrowIcon width={20} height={32} />
                </Pressable>
                <Text style={styles.actionLabel}>Lower</Text>
                <Text style={styles.actionCaption}>Show less</Text>
              </View>
              <View style={styles.actionButtonWrap}>
                <Pressable style={styles.actionButton} onPress={handleComplete}>
                  <CheckIcon width={28} height={20} />
                </Pressable>
                <Text style={styles.actionLabel}>Completed</Text>
                <Text style={styles.actionCaption}>Remove</Text>
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Fills whatever it's mounted inside (see ItemDetailOverlay, which covers
  // the whole app including the tab bar) rather than flex:1, since as an
  // overlay sibling it isn't the sole content of its parent's layout.
  // Deliberately no backgroundColor — Home (with its live Radar/DriftingUp
  // content) is mounted directly behind this overlay, and the whole point of
  // that is for it to show through the gap above the sheet, and further as
  // the sheet is dragged down, not be covered by a solid fill of our own.
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
  },
  sheet: {
    height: '91%',
    backgroundColor: colors.white,
    borderTopLeftRadius: 40,
    borderTopRightRadius: 40,
    overflow: 'hidden',
  },
  sheetInner: {
    flex: 1,
  },
  // Just the X button's row — the only non-scrolling, gesture-detected zone
  // (see dismissPanGesture). Title onward lives inside the ScrollView below
  // and scrolls normally, not pinned.
  header: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: spacing.lg,
    // Tightened from spacing.lg (24) — that read as too much dead air above
    // the X button. Horizontal padding and the gap to the title below
    // (governed by title's own marginTop, untouched) are unaffected.
    paddingTop: 12,
  },
  scrollArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  title: {
    fontFamily: fonts.heading,
    fontSize: 50,
    letterSpacing: 0,
    textTransform: 'uppercase',
    color: colors.text,
    textAlign: 'left',
    marginTop: spacing.sm,
  },
  // One size tier down (matches Create Account's heading size elsewhere in
  // the app, rather than inventing a new number) for titles past
  // LONG_TITLE_THRESHOLD, which are going to wrap to 2-3 lines regardless.
  titleLong: {
    fontSize: 40,
  },
  sectionLabel: {
    fontFamily: fonts.extraBold,
    fontSize: 15,
    color: colors.text,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  segmentedControl: {
    flexDirection: 'row',
    height: 47,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 18,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBorder: {
    borderLeftWidth: 2,
    borderLeftColor: colors.border,
  },
  segmentSelected: {
    backgroundColor: colors.black,
  },
  segmentText: {
    fontFamily: fonts.extraBold,
    fontSize: 22,
    color: colors.black,
  },
  segmentTextSelected: {
    color: colors.white,
  },
  deadlineValue: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.muted,
  },
  emptyActivity: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.muted,
  },
  // Two-tone card: a light gray list zone and a white footer zone, sharing
  // one continuous 2px black rounded outline. overflow:hidden clips both
  // inner zones to the outer corner radius rather than each having its own.
  activityCard: {
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 20,
    overflow: 'hidden',
  },
  activityListZone: {
    backgroundColor: colors.background,
    padding: spacing.md,
    position: 'relative',
  },
  timelineRow: {
    flexDirection: 'row',
    // Centers the marker column against the text column's actual height
    // (bold title + subtitle) instead of the dot sitting level with just
    // the first line.
    alignItems: 'center',
  },
  timelineRowSpaced: {
    marginBottom: spacing.md,
  },
  timelineMarkerColumn: {
    alignItems: 'center',
    width: 24,
    // Breathing room between the dot/line column and the text next to it.
    marginRight: spacing.sm,
  },
  timelineDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 3,
    borderColor: colors.black,
    backgroundColor: colors.white,
  },
  // Spans from the vertical center of the first dot to the vertical center
  // of the last dot via top+bottom (not top+height), so it's exact
  // regardless of how many rows sit between them and never overshoots past
  // the last dot. Each dot is now centered against its row's full content
  // height (timelineAction's lineHeight + reason's marginTop + lineHeight =
  // 20+2+18 = 40, both given explicit lineHeights below so this stays exact
  // rather than an estimate), so the offset is zone padding + half that
  // content height, not zone padding + half the dot's own small size.
  timelineConnector: {
    position: 'absolute',
    left: spacing.md + 12 - 1,
    top: spacing.md + 20,
    bottom: spacing.md + 20,
    width: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  timelineTextColumn: {
    flex: 1,
  },
  timelineAction: {
    fontFamily: fonts.labelBold,
    fontSize: 16,
    lineHeight: 20,
    color: colors.text,
  },
  timelineReason: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 18,
    color: colors.muted,
    marginTop: 2,
  },
  // Flush edge-to-edge with the card's own sides — full width, no inset —
  // so it reads as one continuous divider across the whole card, not a rule
  // floating inside a padded area.
  activityDivider: {
    height: 2,
    backgroundColor: colors.black,
  },
  activityFooterZone: {
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  viewHistoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewHistoryText: {
    fontFamily: fonts.labelBold,
    fontSize: 16,
    color: colors.text,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: spacing.xl,
  },
  actionButtonWrap: {
    alignItems: 'center',
  },
  actionButton: {
    width: 61,
    height: 61,
    borderRadius: 999,
    backgroundColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontFamily: fonts.labelBold,
    fontSize: 16,
    color: colors.text,
    marginTop: spacing.sm,
  },
  actionCaption: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.muted,
  },
});
