import { useEffect, useState } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Pressable, ScrollView, StyleSheet, Text, type LayoutChangeEvent, View } from 'react-native';
import Animated, { SlideInDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { computeDrift, explainAttention, explainAttentionDirection } from '@/lib/drift';
import { SETTLE_DURATION, SETTLE_EASING } from '@/lib/motion';
import { reasonTag } from '@/lib/reasons';
import type { Item } from '@/lib/types';
import { colors, fonts, spacing } from '@/theme';

const MAX_CARDS = 3;
// Just over half the screen width — roughly 1.5 cards visible at once (one
// full card plus a partial peek of the next), narrower than a near-full-width
// card but wider than the original 180 so titles wrap less. Titles that don't
// fit on one line still wrap rather than truncate with an ellipsis.
const CARD_WIDTH = 210;
// Matches cardText's rendered width inside a card (CARD_WIDTH minus the
// card's own horizontal padding) — the hidden measurement copy needs this
// exact width so it wraps identically to the real title.
const TITLE_MEASURE_WIDTH = CARD_WIDTH - spacing.md * 2;

interface DriftingUpSheetProps {
  items: Item[];
  now?: Date;
  onItemPress?: (item: Item) => void;
  // Reports the sheet's natural (expanded) height so the Radar can treat it
  // as a permanent bottom inset when centering — the sheet covers part of
  // the radar regardless of collapse state, since collapsing only moves it
  // via transform, not its laid-out height.
  onHeightChange?: (height: number) => void;
}

// "Drifting Up" means actually trending up right now, not just currently
// HIGH/MEDIUM — an item sitting at MEDIUM but stable (no active upward
// force) doesn't belong here, even though it'd still show as MEDIUM
// elsewhere on the radar.
function topItems(items: Item[], now: Date): { item: Item; attentionScore: number }[] {
  return items
    .map((item) => ({ item, ...computeDrift(item, now) }))
    .filter(({ attentionState }) => attentionState === 'HIGH' || attentionState === 'MEDIUM')
    .filter(({ item }) => explainAttentionDirection(item, now) === 'up')
    .sort((a, b) => b.attentionScore - a.attentionScore)
    .slice(0, MAX_CARDS);
}

export default function DriftingUpSheet({ items, now = new Date(), onItemPress, onHeightChange }: DriftingUpSheetProps) {
  const ranked = topItems(items, now);

  // Cards align their reason/priority rows regardless of how many lines
  // their own title took — whichever visible card's title is tallest sets a
  // shared minHeight every card's title area reserves. Measured via an
  // invisible mirror of each title (same font/width) rather than the real,
  // visible Text — using the same element to both measure and receive the
  // resulting minHeight would feed back into itself (an already-padded
  // element reports its padded height, not its natural one).
  const [titleHeights, setTitleHeights] = useState<Record<string, number>>({});
  const maxTitleHeight = Math.max(0, ...ranked.map(({ item }) => titleHeights[item.id] ?? 0));

  function handleTitleMeasured(id: string, event: LayoutChangeEvent) {
    const height = event.nativeEvent.layout.height;
    setTitleHeights((prev) => (prev[id] === height ? prev : { ...prev, [id]: height }));
  }

  const [sheetHeight, setSheetHeight] = useState(0);
  // Measured from the handle row itself, so the collapsed "peek" is exactly
  // that row's height — never enough to show a sliver of the heading below it.
  const [handleAreaHeight, setHandleAreaHeight] = useState(0);
  const translateY = useSharedValue(0);
  const collapsed = useSharedValue(false);

  // The sheet unmounts (renders null) once there's nothing to show, at
  // which point its inset should drop back to 0 rather than staying stuck
  // at the last-measured height.
  useEffect(() => {
    if (ranked.length === 0) onHeightChange?.(0);
  }, [ranked.length, onHeightChange]);

  const collapsedOffset = Math.max(0, sheetHeight - handleAreaHeight);

  function snapTo(isCollapsed: boolean) {
    'worklet';
    collapsed.value = isCollapsed;
    translateY.value = withTiming(isCollapsed ? collapsedOffset : 0, {
      duration: SETTLE_DURATION,
      easing: SETTLE_EASING,
    });
  }

  // Constrained to vertical drags (activeOffsetY/failOffsetX) so a mostly-
  // horizontal drag falls through to the card row's own horizontal scroll
  // instead of being stolen by the dismiss gesture.
  const panGesture = Gesture.Pan()
    .activeOffsetY([-10, 10])
    .failOffsetX([-15, 15])
    .onUpdate((event) => {
      const base = collapsed.value ? collapsedOffset : 0;
      translateY.value = Math.min(collapsedOffset, Math.max(0, base + event.translationY));
    })
    .onEnd((event) => {
      const shouldCollapse = translateY.value > collapsedOffset / 2 || event.velocityY > 500;
      snapTo(shouldCollapse);
    });

  const tapGesture = Gesture.Tap().onEnd(() => {
    snapTo(!collapsed.value);
  });

  const gesture = Gesture.Exclusive(tapGesture, panGesture);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  if (ranked.length === 0) return null;

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        entering={SlideInDown.duration(SETTLE_DURATION).easing(SETTLE_EASING)}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height;
          setSheetHeight(height);
          onHeightChange?.(height);
        }}
        style={[styles.sheet, animatedStyle]}
      >
        <View style={styles.handleRow} onLayout={(event) => setHandleAreaHeight(event.nativeEvent.layout.height)}>
          <View style={styles.handle} />
        </View>
        <Text style={styles.heading}>Drifting Up</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardRow}>
          {ranked.map(({ item }) => (
            <Pressable key={item.id} style={styles.card} onPress={() => onItemPress?.(item)}>
              <Text style={[styles.cardText, { minHeight: maxTitleHeight || undefined }]}>{item.text}</Text>
              <Text style={styles.reasonTag}>{reasonTag(explainAttention(item, now))}</Text>
              <Text style={styles.levelTag}>{item.attentionState}</Text>
              {/* Invisible mirror, purely to measure this title's natural
                  (unpadded) height — see maxTitleHeight above. */}
              <Text
                pointerEvents="none"
                style={[styles.cardText, styles.hiddenMeasureText, { width: TITLE_MEASURE_WIDTH }]}
                onLayout={(event) => handleTitleMeasured(item.id, event)}
              >
                {item.text}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </GestureDetector>
  );
}

// Figma spec: the sheet and its cards are two distinct layers — a white
// outer container (radius 40) holding cards in the page's own background
// color (radius 18, 2px black border), not white-on-white.
const styles = StyleSheet.create({
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 40,
    borderTopRightRadius: 40,
    overflow: 'hidden',
    paddingBottom: spacing.lg,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 8,
  },
  handleRow: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
    alignSelf: 'center',
  },
  heading: {
    fontFamily: fonts.heading,
    fontSize: 35,
    letterSpacing: 0,
    textTransform: 'uppercase',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  cardRow: {
    paddingHorizontal: spacing.lg,
    gap: 12,
  },
  card: {
    width: CARD_WIDTH,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 18,
    padding: spacing.md,
    backgroundColor: colors.background,
  },
  cardText: {
    fontFamily: fonts.labelBold,
    // No numberOfLines cap — a long title wraps to as many lines as it needs
    // and the card grows to fit, never ellipsizing. minHeight is applied
    // per-card at render time (see maxTitleHeight) so every card's reason/
    // priority rows still land at the same Y regardless of title length —
    // shorter titles get blank space added below them instead of sitting
    // higher than a neighboring card's longer, wrapped title.
    fontSize: 18,
    lineHeight: 22,
    color: colors.text,
  },
  hiddenMeasureText: {
    position: 'absolute',
    opacity: 0,
  },
  reasonTag: {
    fontFamily: fonts.labelBold,
    fontSize: 14,
    lineHeight: 18,
    // No fixed height here (unlike cardText) — only the title reserves
    // worst-case space for alignment. The reason-to-priority gap stays
    // compact and natural; reason text wrapping to 2 lines in one card
    // occasionally nudging that one card's priority label slightly is an
    // acceptable tradeoff for not padding every card with extra empty space.
    color: 'rgba(0, 0, 0, 0.6)',
    marginTop: spacing.sm,
  },
  levelTag: {
    fontFamily: fonts.labelBold,
    fontSize: 20,
    textTransform: 'uppercase',
    color: colors.text,
    marginTop: spacing.sm,
  },
});
