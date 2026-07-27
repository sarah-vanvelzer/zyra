import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import DriftingUpSheet from '@/components/DriftingUpSheet';
import { useItems } from '@/components/ItemsProvider';
import Radar from '@/components/Radar';
import type { Item } from '@/lib/types';
import { colors, fonts, spacing, typography } from '@/theme';

const RADAR_SIZE = 440;

// Where the fade mask's solid region ends and its transparent-fade region
// begins, as a fraction of the mask's own height — 158/193 (see fadeMask
// style below). Generated densely (not a handful of hand-picked stops) from
// a smootherstep ease — 6t^5-15t^4+10t^3 — rather than a plain raised-cosine:
// smootherstep has a zero first AND second derivative at both ends (cosine
// only has the first), so the curve doesn't just slow down near solid/fully-
// transparent, it settles into them with no perceptible kink at either
// boundary — the difference between a soft vignette and a fade that still
// reads as a hard edge right where it starts or ends. Stop count bumped
// (20->40) too, purely to keep the piecewise-linear SVG interpolation between
// stops indistinguishable from the true curve — same fade zone, same height,
// just a smoother curve within it.
const FADE_START_OFFSET = 158 / 193;
const FADE_STOP_COUNT = 40;
function smootherstep(t: number): number {
  return 6 * t ** 5 - 15 * t ** 4 + 10 * t ** 3;
}
const FADE_GRADIENT_STOPS = [
  { offset: '0', opacity: 1 },
  ...Array.from({ length: FADE_STOP_COUNT }, (_, i) => {
    const t = i / (FADE_STOP_COUNT - 1);
    const opacity = 1 - smootherstep(t);
    const offset = FADE_START_OFFSET + t * (1 - FADE_START_OFFSET);
    return { offset: offset.toFixed(4), opacity };
  }),
];

// How far the heading + radar canvas block shifts up as one rigid unit (see
// shiftedBlock below) to reclaim some of the dead space that used to sit
// above the heading — a plain point shift, not tied to the 852 reference
// frame, since it's a transform applied after layout, not a repositioning of
// any single element's own top/height. Deliberately modest, not a big jump.
const HEADING_RADAR_SHIFT_UP = 40;

export default function HomeScreen() {
  const { items, refreshItems, setOpenItem, followSignal } = useItems();
  const [sheetHeight, setSheetHeight] = useState(0);

  // Drives the top inset directly (see the plain View below, not
  // SafeAreaView) — the context value this reads from is seeded
  // synchronously by SafeAreaProvider's initialMetrics and correct from the
  // very first render, on every mount including a logout→login remount, not
  // just a cold app launch.
  const insets = useSafeAreaInsets();

  // Reload on every focus (not just mount) so an item just added on the Add
  // tab shows up the moment the user lands back here, on both the radar and
  // the "Drifting Up" sheet, without a manual refresh. Boost/Lower/Completed
  // from the Item Detail overlay update this same shared items state
  // directly (see ItemsProvider), so they don't need a re-fetch at all. Tabs
  // keeps screens mounted across tab switches, so a mount-only effect
  // wouldn't refire.
  useFocusEffect(
    useCallback(() => {
      refreshItems();
    }, [refreshItems]),
  );

  const openItem = (item: Item) => setOpenItem(item);

  return (
    // Plain View with paddingTop from useSafeAreaInsets(), not SafeAreaView —
    // see the comment on `insets` above for why: SafeAreaView resolves its
    // inset through its own native view, which (confirmed by direct
    // instrumentation) can take an extra native layout pass to settle on a
    // fresh remount, independent of the JS-side inset value already being
    // correct from render one. Driving the padding straight from the hook's
    // value sidesteps that path entirely — nothing here depends on a native
    // layout pass resolving after the fact.
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.radarArea}>
        {/* Heading, fade mask, and the radar canvas all move together as one
            rigid unit via this single transform — same mechanism Radar
            itself uses for pinch/pan, so there's no risk of the heading and
            canvas drifting out of sync the way separately-tuned percentage
            offsets could. The Drifting Up sheet is a sibling OUTSIDE this
            wrapper, so it stays exactly where it was. Radar's own internal
            size/centering logic is untouched — it's simply painted higher on
            screen, not reconfigured. */}
        <View style={styles.shiftedBlock}>
          {items.length > 0 ? (
            /* The radar is deliberately larger than the screen for more
                spread between dots — Radar handles its own pinch-to-zoom/pan
                gestures internally, so it just needs to fill this area. */
            <Radar
              items={items}
              size={RADAR_SIZE}
              bottomInset={sheetHeight}
              onItemPress={openItem}
              followSignal={followSignal}
            />
          ) : (
            <Text style={styles.emptyText}>Nothing pulled into focus yet.</Text>
          )}

          {/* Fade behind the heading: solid #F5F5F5 (matching the plain
              background exactly, no blur — a blurred layer has its own hard
              edge where it gets clipped, which reads as a visible seam) only
              just past the heading's own bottom edge, then a short,
              smootherstep-eased gradient to fully transparent — eased so the
              rate of change is zero at both ends (leaving solid, settling
              into transparent), which is what reads as a soft vignette
              rather than a hard line at either boundary. Sits above the
              radar but below the heading text. */}
          <View pointerEvents="none" style={styles.fadeMask}>
            <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
              <Defs>
                <LinearGradient id="radarFade" x1="0" y1="0" x2="0" y2="1">
                  {FADE_GRADIENT_STOPS.map(({ offset, opacity }) => (
                    <Stop key={offset} offset={offset} stopColor={colors.background} stopOpacity={opacity} />
                  ))}
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#radarFade)" />
            </Svg>
          </View>

          <Text style={styles.heading}>On Your Radar</Text>
        </View>

        {items.length > 0 && (
          <View style={styles.sheetOverlay} pointerEvents="box-none">
            <DriftingUpSheet items={items} onItemPress={openItem} onHeightChange={setSheetHeight} />
          </View>
        )}
      </View>
    </View>
  );
}

// Figma reference frame is 393x852 — heading position and the fade mask's
// height are percentages of that frame rather than hardcoded points, so they
// hold proportionally across device sizes.
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  radarArea: {
    flex: 1,
  },
  // absoluteFillObject so it occupies the exact same box radarArea would
  // have given it directly (Radar's own centering math is relative to that
  // box's full size, unchanged) — only the transform shifts where that box
  // is actually painted.
  shiftedBlock: {
    ...StyleSheet.absoluteFillObject,
    transform: [{ translateY: -HEADING_RADAR_SHIFT_UP }],
  },
  heading: {
    position: 'absolute',
    left: '8.4%', // 33 / 393
    top: '8.69%', // 74 / 852 — nudged up slightly from the original 94/852
    fontFamily: fonts.heading,
    fontSize: 60,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
  fadeMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    // Solid down to 158/852 (heading now at top:74 with ~72pt natural
    // height, so heading bottom ~146 + a small buffer), then a short,
    // gently-eased 35pt gradient to fully transparent by 193/852 — must stay
    // in sync with Radar's TOP_INSET_RATIO, which treats that same 158/852
    // point (where solid ends) as the top bound for auto-centering.
    height: '22.65%', // 193 / 852
    overflow: 'hidden',
  },
  sheetOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  emptyText: {
    ...typography.body,
    color: colors.muted,
    // Heading is now absolutely positioned (it floats over the radar, not
    // pushed by flow), so this needs its own clearance below it — roughly
    // the fade mask's own height — instead of inheriting space from a
    // header element above.
    marginTop: '23%',
    paddingHorizontal: spacing.lg,
  },
});
