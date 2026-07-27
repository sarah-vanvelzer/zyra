import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Extrapolation,
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDecay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { FollowSignal } from '@/components/ItemsProvider';
import {
  DOT_SIZE,
  EDGE_MARGIN,
  getClusterFocus,
  getRingRadii,
  LABEL_AVG_CHAR_WIDTH,
  LABEL_LINE_HEIGHT,
  LABEL_MAX_WIDTH,
  LABEL_TOP_OFFSET,
  LABEL_WIDTH,
  LABEL_WIDTH_STEP,
  layoutRadarItems,
  type RadarLayoutItem,
} from '@/lib/radarLayout';
import { DRIFT_REPOSITION_DURATION, LABEL_FADE_SNAP_DURATION, SETTLE_DURATION, SETTLE_EASING } from '@/lib/motion';
import type { Item } from '@/lib/types';
import { colors, typography } from '@/theme';

interface RadarProps {
  items: Item[];
  size?: number;
  now?: Date;
  onItemPress?: (item: Item) => void;
  // The Drifting Up sheet's height — treated as a permanent bottom inset
  // excluded from the default centering, so the cluster focus lands in the
  // middle of the space actually visible above the sheet, not the full
  // viewport (the sheet covers the bottom regardless of its collapse state,
  // since collapsing only moves it via transform, not its laid-out height).
  bottomInset?: number;
  // Set (to a fresh object, every time — see ItemsProvider) whenever an item
  // is Boosted/Lowered — Radar pans the camera onto it at the current zoom,
  // so a reposition that lands outside the current framing doesn't read as
  // the item vanishing (Boost/Lower can legitimately move an item a long way
  // — the camera never auto-follows on its own otherwise).
  followSignal?: FollowSignal | null;
}

// The default view is zoomed in enough to read labels — seeing every item at
// once isn't the goal; panning/zooming out to explore more of the radar is
// expected, not a fallback.
const DEFAULT_SCALE = 1.6;
// Absolute floor — never zoom out past the content's native 1:1 size. The
// real, effective minimum is computed per-viewport at runtime (see
// `minScale` below) so zooming out always leaves the rings reasonably
// filling the screen instead of shrinking to a small island with big empty
// margins; this constant is just the last-resort backstop before that
// measurement is available.
const MIN_SCALE = 1;
const MAX_SCALE = 3;

// Labels fade to just dots as the view zooms out and items draw closer
// together on screen, then fade back in on zooming past DEFAULT_SCALE again
// — map-style place-label behavior. Tied directly to the live scale value so
// it tracks the pinch gesture continuously rather than snapping at a point.
const LABEL_FADE_START = DEFAULT_SCALE;

// Soft resistance past the pan/zoom bounds during an active gesture (rather
// than a hard wall), settled back within bounds with a damped timing curve
// (never a spring) once the gesture ends.
const OVERFLOW_DAMPING = 0.35;

// A raw 1:1 mapping of finger movement to translateX/Y read as too twitchy —
// small drags covered a lot of ground. Slightly damped instead (applied to
// both the live drag and the release-velocity fling, so a flick decelerates
// proportionally too) — pinch/zoom is untouched, this only tames pan.
const PAN_SENSITIVITY = 0.7;

function dampenOverflow(value: number, min: number, max: number, damping = OVERFLOW_DAMPING): number {
  'worklet';
  if (value > max) return max + (value - max) * damping;
  if (value < min) return min + (value - min) * damping;
  return value;
}

function clampNum(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(max, Math.max(min, value));
}

// The fade mask behind "ON YOUR RADAR" (see app/(tabs)/index.tsx) is solid
// down to 158/852 of the frame, then a short gradient to transparent — that
// solid-end point is where content actually starts being visible, so it's
// the real top bound for centering, not the literal top of the viewport.
// Must stay in sync with index.tsx's fadeMask geometry.
const TOP_INSET_RATIO = 158 / 852;

// Centers the cluster within [topInset, viewportHeight - bottomInset]
// instead of the full viewport — offsetting by verticalRestY (see below)
// rather than landing on the viewport's literal geometric center.
function clusterCenteredTranslateY(clusterY: number, center: number, verticalRestY: number): number {
  return -(clusterY - center) * DEFAULT_SCALE + verticalRestY;
}

// Extra breathing room, in screen px, the auto-centered default view keeps
// below the heading/fade's own solid-end boundary (topInset) — clearing the
// fade doesn't by itself guarantee a dot or label doesn't still visually
// crowd "ON YOUR RADAR"; this reserves a bit more room specifically for that.
const MIN_TOP_MARGIN = 24;

// Where the single topmost dot (by local y, not the cluster's weighted
// centroid) actually lands on screen for a given translateY — same delta
// math as RadarDot's own positionStyle, evaluated at DEFAULT_SCALE since
// this only ever runs for the one-time default-camera computations below.
function topmostDotScreenY(positioned: RadarLayoutItem[], center: number, containerTop: number, translateY: number): number {
  if (positioned.length === 0) return Infinity;
  const minY = Math.min(...positioned.map((p) => p.y));
  return containerTop + minY * DEFAULT_SCALE - center * (DEFAULT_SCALE - 1) - DOT_SIZE / 2 + translateY;
}

// The cluster-weighted centering above targets the *average* position of all
// items, not any single one — a high-priority dot can still land right under
// (or above) the heading if its angle happens to sit above the cluster's own
// centroid, even though the centroid itself lands safely below it. This
// nudges translateY further down, only if needed, so the actual topmost dot
// never renders above topInset + MIN_TOP_MARGIN — the centering algorithm
// itself (clusterCenteredTranslateY) is untouched; this is a floor applied
// on top of whatever it produces.
function clampToTopFloor(
  translateY: number,
  positioned: RadarLayoutItem[],
  center: number,
  containerTop: number,
  topInset: number,
): number {
  const minAllowedTop = topInset + MIN_TOP_MARGIN;
  const actualTop = topmostDotScreenY(positioned, center, containerTop, translateY);
  if (actualTop >= minAllowedTop) return translateY;
  return translateY + (minAllowedTop - actualTop);
}

// The pan boundary at a given zoom level — just enough to reach the content's
// edge, never past it. Ties directly to the same contentRadius/viewport
// numbers minScale is derived from, so pan and zoom-out share one boundary:
// at minScale, contentRadius * scale roughly equals the viewport's larger
// dimension, so the bound on that axis collapses to ~0 (nothing left to pan
// to) exactly as the ring's edge reaches the screen edge.
function maxPanFor(scaleValue: number, contentRadius: number, viewportExtent: number): number {
  'worklet';
  return Math.max(0, contentRadius * scaleValue - viewportExtent / 2);
}

interface LabelFootprint {
  id: string;
  x: number;
  y: number;
  attentionScore: number;
  textLength: number;
}

// Both keyed by item id. `widths` only ever holds entries for labels that
// had to grow past LABEL_WIDTH to resolve a collision — everything else
// falls back to the default in RadarDot.
interface LabelLayout {
  hidden: Record<string, boolean>;
  widths: Record<string, number>;
}

function charsPerLineForWidth(width: number): number {
  'worklet';
  return Math.max(1, Math.floor(width / LABEL_AVG_CHAR_WIDTH));
}

function estimateLabelHeightWorklet(textLength: number, width: number): number {
  'worklet';
  const lines = Math.max(1, Math.ceil(textLength / charsPerLineForWidth(width)));
  return lines * LABEL_LINE_HEIGHT;
}

interface LabelRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function labelRect(centerX: number, dotY: number, width: number, textLength: number): LabelRect {
  'worklet';
  const top = dotY + LABEL_TOP_OFFSET;
  return {
    left: centerX - width / 2,
    right: centerX + width / 2,
    top,
    bottom: top + estimateLabelHeightWorklet(textLength, width),
  };
}

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  'worklet';
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// Live, zoom-dependent collision check — re-run on the UI thread every time
// `scale` changes (see the useDerivedValue call below), not decided once and
// cached. Two labels that collide zoomed out can end up with plenty of
// clearance zoomed in: their on-screen distance grows with scale (semantic
// zoom — see RadarDot's positionStyle) while each label's own box size stays
// constant unless widened here. Pan is deliberately excluded — it shifts
// every dot by the same amount, so it never changes the distance between any
// pair, only where the pair sits on screen.
//
// For each colliding pair, widening is tried before hiding: growing a label
// past LABEL_WIDTH lets long text wrap to fewer lines, shrinking its box —
// often enough on its own to clear an overlap with a neighbor sitting below
// or beside it. Try widening `a` alone, then `b` alone, then both together,
// each up to LABEL_MAX_WIDTH; only once none of that separates the pair does
// the lower-priority label get hidden, exactly as before.
//
// Canvas-edge clipping is NOT this function's concern — that's a one-time,
// zoom-independent constraint on where a LOW-band dot is ever placed (see
// the LOW-band radius cap in lib/radarLayout.ts), not something re-checked
// against the current viewport here. A live, pan/zoom-aware version of this
// used to live in this function too; it caused labels to hide themselves
// whenever an item merely scrolled near the edge of the current *viewport*
// at some zoom level, which has nothing to do with the canvas's real bounds
// and isn't the actual failure mode this app needs to guard against.
function computeLabelLayout(footprints: LabelFootprint[], scaleValue: number, center: number): LabelLayout {
  'worklet';
  const hidden: Record<string, boolean> = {};
  const widths: Record<string, number> = {};

  for (let i = 0; i < footprints.length; i++) {
    for (let j = i + 1; j < footprints.length; j++) {
      const a = footprints[i];
      const b = footprints[j];
      if (hidden[a.id] || hidden[b.id]) continue;

      // Same delta math as positionStyle, minus translateX/Y (a uniform
      // shift that never changes the distance between any two dots, so it
      // can't affect whether a pair collides).
      const aX = center + (a.x - center) * scaleValue;
      const aY = center + (a.y - center) * scaleValue;
      const bX = center + (b.x - center) * scaleValue;
      const bY = center + (b.y - center) * scaleValue;

      const aWidth = widths[a.id] ?? LABEL_WIDTH;
      const bWidth = widths[b.id] ?? LABEL_WIDTH;

      if (!rectsOverlap(labelRect(aX, aY, aWidth, a.textLength), labelRect(bX, bY, bWidth, b.textLength))) continue;

      let resolved = false;

      for (let w = aWidth + LABEL_WIDTH_STEP; w <= LABEL_MAX_WIDTH && !resolved; w += LABEL_WIDTH_STEP) {
        if (!rectsOverlap(labelRect(aX, aY, w, a.textLength), labelRect(bX, bY, bWidth, b.textLength))) {
          widths[a.id] = w;
          resolved = true;
        }
      }

      if (!resolved) {
        for (let w = bWidth + LABEL_WIDTH_STEP; w <= LABEL_MAX_WIDTH && !resolved; w += LABEL_WIDTH_STEP) {
          if (!rectsOverlap(labelRect(aX, aY, aWidth, a.textLength), labelRect(bX, bY, w, b.textLength))) {
            widths[b.id] = w;
            resolved = true;
          }
        }
      }

      if (!resolved) {
        const aMaxRect = labelRect(aX, aY, LABEL_MAX_WIDTH, a.textLength);
        const bMaxRect = labelRect(bX, bY, LABEL_MAX_WIDTH, b.textLength);
        if (!rectsOverlap(aMaxRect, bMaxRect)) {
          widths[a.id] = LABEL_MAX_WIDTH;
          widths[b.id] = LABEL_MAX_WIDTH;
          resolved = true;
        }
      }

      if (!resolved) {
        const loserId = a.attentionScore >= b.attentionScore ? b.id : a.id;
        hidden[loserId] = true;
      }
    }
  }

  return { hidden, widths };
}

interface RadarDotProps {
  item: Item;
  x: number;
  y: number;
  center: number;
  scale: SharedValue<number>;
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
  // Live hidden/widths maps, recomputed reactively as scale changes (see
  // computeLabelLayout) — the dot still renders either way; a label's text
  // either widens (up to LABEL_MAX_WIDTH) to try to clear a collision on its
  // own, or has its opacity zeroed if even that couldn't resolve it.
  labelLayout: SharedValue<LabelLayout>;
  // The label/dot crossfade's own opacity — tracks scale continuously while
  // a pinch is actively in progress, but is a distinct value from `scale`
  // itself so it can snap-settle to a full endpoint (0 or 1) on release
  // instead of freezing wherever the gesture happened to end. See
  // pinchGesture below.
  labelOpacity: SharedValue<number>;
  onPress?: () => void;
}

// Positioned via a small transform delta (not by scaling the dot/label
// themselves) — this is the semantic-zoom trick: as scale/translate change,
// the dot's on-screen position shifts around the shared focal center exactly
// like a scaled canvas would, but the dot and its label are never wrapped in
// a scale transform, so their own visual size stays constant regardless of
// zoom level. The label's opacity is a separate animated style so the dot
// itself never fades — only the text does, per the map-label behavior.
function RadarDot({ item, x, y, center, scale, translateX, translateY, labelLayout, labelOpacity, onPress }: RadarDotProps) {
  // x/y are tweened, not applied directly — a rank shift within a band (see
  // lib/radarLayout.ts) can move an item to a new radius/angle between
  // renders even though its own score didn't change, and that should read as
  // a deliberate drift, not an instant jump. React preserves this component
  // instance across re-renders (key={item.id} in the parent), so these
  // shared values persist and smoothly retarget whenever x/y actually
  // change; if they didn't change (rank unaffected), this is a same-value
  // no-op with nothing to animate — no extra bookkeeping needed to suppress
  // it separately.
  const animatedX = useSharedValue(x);
  const animatedY = useSharedValue(y);

  useEffect(() => {
    animatedX.value = withTiming(x, { duration: DRIFT_REPOSITION_DURATION, easing: SETTLE_EASING });
    animatedY.value = withTiming(y, { duration: DRIFT_REPOSITION_DURATION, easing: SETTLE_EASING });
  }, [x, y]);

  const positionStyle = useAnimatedStyle(() => ({
    left: animatedX.value - LABEL_MAX_WIDTH / 2,
    top: animatedY.value - DOT_SIZE / 2,
    transform: [
      { translateX: (animatedX.value - center) * (scale.value - 1) + translateX.value },
      { translateY: (animatedY.value - center) * (scale.value - 1) + translateY.value },
    ],
  }));

  const labelStyle = useAnimatedStyle(() => {
    const layout = labelLayout.value;
    // Zeroed out entirely (not just faded) whenever widening this label up
    // to LABEL_MAX_WIDTH still couldn't clear a collision with a
    // higher-priority neighbor — re-evaluated live as scale changes, so it
    // reappears the moment zooming in gives it enough room, rather than
    // staying hidden once decided.
    if (layout.hidden[item.id]) return { opacity: 0 };
    return {
      width: layout.widths[item.id] ?? LABEL_WIDTH,
      opacity: labelOpacity.value,
    };
  });

  return (
    // Wrap is sized/centered for the widest a label could ever grow to
    // (LABEL_MAX_WIDTH) so a widened label never clips — the dot and a
    // narrower (unwidened) label both still land centered on `x` regardless,
    // since itemPressable's alignItems:'center' centers within whatever
    // width the wrap has, and the wrap itself is centered on `x`. left/top
    // now live inside positionStyle (driven by animatedX/animatedY), not as
    // a separate static style.
    <Animated.View style={[styles.itemWrap, positionStyle]}>
      <Pressable style={styles.itemPressable} onPress={onPress} hitSlop={8}>
        <View style={styles.dot} />
        {/* No numberOfLines cap — the full title always renders (up to the
            56-char cap already enforced where items are created); a long
            title just wraps to more lines instead of ellipsizing. Always
            rendered (visibility is opacity-only, see labelStyle) since
            labelLayout is a live UI-thread value React can't branch on at
            render time. */}
        <Animated.Text style={[styles.label, labelStyle]}>{item.text}</Animated.Text>
      </Pressable>
    </Animated.View>
  );
}

const RING_BORDER_WIDTH = 1.5;

interface RadarRingProps {
  radius: number;
  center: number;
  scale: SharedValue<number>;
}

// Rings sit inside ringsAnimatedStyle's scale transform (see below) so their
// radius grows with zoom like map gridlines — but a transform scale stretches
// stroke width right along with everything else, so at MAX_SCALE a 1.5pt
// border would render 3x heavier. Counter-scaling borderWidth by 1/scale
// keeps the stroke itself a constant, subtle weight on screen at every zoom
// level, independent of how big the ring itself is drawn.
function RadarRing({ radius, center, scale }: RadarRingProps) {
  const strokeStyle = useAnimatedStyle(() => ({
    borderWidth: RING_BORDER_WIDTH / scale.value,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        {
          width: radius * 2,
          height: radius * 2,
          borderRadius: radius,
          left: center - radius,
          top: center - radius,
        },
        strokeStyle,
      ]}
    />
  );
}

// How often the internal clock (used only when the caller doesn't pass
// `now` explicitly — the normal case, see RadarClock below) ticks forward.
// Drift scores move on the order of hours/days (aging, dormancy, deadline
// proximity), so anything sub-minute is wasted precision — this just needs
// to be frequent enough that a score crossing a band threshold shows up
// within a reasonable window, not every render.
const CLOCK_TICK_MS = 60_000;

// How long to wait for more onLayout measurements to arrive before
// committing the batch — ~2 frames, long enough to coalesce a burst of
// labels finishing layout in quick succession, short enough that the
// resulting reflow still feels instant rather than a visible delay.
const MEASUREMENT_BATCH_MS = 32;

// How long the canvas takes to fade in once it's ready (see isReady below)
// — quick enough to read as "appearing", not a lingering loading transition.
const CONTENT_FADE_IN_DURATION = 200;

// A fresh `new Date()` on every render (the old default parameter value)
// meant layoutRadarItems's input changed on literally every render for a
// reason with zero visual relevance at sub-minute granularity, defeating
// any memoization keyed on it. This ticks on its own schedule instead,
// decoupled from React's render cycle — only mounts/unmounts the interval
// once, and every value it produces is stable for CLOCK_TICK_MS at a time
// regardless of how often the component around it re-renders.
function useRadarClock(explicitNow?: Date): Date {
  const [tick, setTick] = useState(() => new Date());
  useEffect(() => {
    if (explicitNow) return;
    const interval = setInterval(() => setTick(new Date()), CLOCK_TICK_MS);
    return () => clearInterval(interval);
  }, [explicitNow]);
  return explicitNow ?? tick;
}

// Fields that actually feed computeDrift's score (userWeight, dismissCount,
// deadline, createdAt, lastInteractionAt) or the layout pass more directly
// (id for identity/ordering, text for label size) — deliberately NOT the
// item objects' own reference identity, which changes on every refetch from
// storage even when nothing relevant about any item actually did. Used as a
// useMemo dependency so the expensive angle/radius/collision-resolution
// pipeline only re-runs when something in here actually changed, not on
// every render some unrelated state update (opening the item detail sheet,
// typing on a different screen, a context value that merely got a new
// object identity) happens to cause.
function itemsSignature(items: Item[]): string {
  return items
    .map((i) => `${i.id}:${i.userWeight}:${i.dismissCount}:${i.deadline ?? ''}:${i.createdAt}:${i.lastInteractionAt}:${i.text}`)
    .join('|');
}

// Concentric rings are visual distance guides only — no numeric axis.
// Dot placement comes from layoutRadarItems: distance from center is driven
// by the drift engine, angle by a stable per-item hash nudged just enough to
// keep labels from overlapping. That layout is computed once in JS; pinch/pan
// only ever transforms the rendered result, so gestures stay smooth without
// re-running collision avoidance every frame.
//
// Zoom is "semantic": rings (pure geometry, no content) scale visually like
// a map's gridlines, but dots and labels only ever reposition — see RadarDot.
function Radar({ items, size = 440, now: explicitNow, onItemPress, bottomInset = 0, followSignal = null }: RadarProps) {
  const center = size / 2;
  const maxRadius = center - EDGE_MARGIN;
  const now = useRadarClock(explicitNow);

  // Real, onLayout-measured label heights, keyed by item id — layoutRadarItems
  // uses these (falling back to a character-count estimate for anything not
  // measured yet) to make collision avoidance a hard constraint instead of a
  // best-effort one. See the invisible measurer Texts rendered below: same
  // font/width as the real label, so the height they report is the height
  // the real label will actually take up.
  const [labelHeights, setLabelHeights] = useState<Record<string, number>>({});
  const labelHeightsMap = useMemo(() => new Map(Object.entries(labelHeights)), [labelHeights]);

  // onLayout fires once per label, independently, often across several
  // consecutive frames rather than all in the same tick — committing each
  // one straight to state used to mean up to MAX_VISIBLE_ITEMS separate
  // re-renders (each one re-running the full, expensive layout pass) right
  // after mount or after any item-set change, instead of one. Batched into a
  // ref instead and flushed as a single state update once measurements stop
  // arriving for a short moment, so the layout pass reruns once, after
  // they've actually settled, not once per label.
  const pendingHeightsRef = useRef<Record<string, number>>({});
  const flushHeightsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleLabelMeasured(id: string, height: number) {
    pendingHeightsRef.current[id] = height;
    if (flushHeightsTimerRef.current) clearTimeout(flushHeightsTimerRef.current);
    flushHeightsTimerRef.current = setTimeout(() => {
      flushHeightsTimerRef.current = null;
      const pending = pendingHeightsRef.current;
      pendingHeightsRef.current = {};
      setLabelHeights((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [pendingId, pendingHeight] of Object.entries(pending)) {
          if (next[pendingId] !== pendingHeight) {
            next[pendingId] = pendingHeight;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, MEASUREMENT_BATCH_MS);
  }

  useEffect(
    () => () => {
      if (flushHeightsTimerRef.current) clearTimeout(flushHeightsTimerRef.current);
    },
    [],
  );

  // Drops measurements for items no longer in the list (completed, or
  // simply aged out of the top-15 cap) so this doesn't grow unbounded over a
  // long-lived session — items' own text never changes post-creation, so a
  // still-present item's measurement stays valid indefinitely and is never
  // needlessly re-measured.
  useEffect(() => {
    const validIds = new Set(items.map((i) => i.id));
    setLabelHeights((prev) => {
      let changed = false;
      const next: Record<string, number> = {};
      for (const [id, height] of Object.entries(prev)) {
        if (validIds.has(id)) next[id] = height;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [items]);

  // The actual expensive pass (angle assignment, rank-based radius, the
  // collision resolver, bounds clamping) — memoized so it only re-runs when
  // the items that feed it, the label measurements, or the coarse clock
  // above actually change, not on every render some unrelated prop/state
  // change (a parent re-render, a different screen's state update) causes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const positioned = useMemo(
    () => layoutRadarItems(items, size, now, labelHeightsMap),
    [itemsSignature(items), size, now.getTime(), labelHeightsMap],
  );
  const ringRadii = getRingRadii(maxRadius);
  const outerRingRadius = ringRadii[ringRadii.length - 1];

  // The real zoom-out floor: whichever viewport dimension is larger relative
  // to the outermost ring's actual on-screen diameter, so the last ring's
  // edge lands right at the viewport edge at max zoom-out — there's nothing
  // beyond it, so nothing should ever show blank space past it. The shorter
  // dimension is still reachable by panning, which is expected. Falls back
  // to the absolute MIN_SCALE floor until the viewport has been measured.
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);
  // True once BOTH the live viewport has been measured (so the camera's
  // translateX/Y below reflect the real container, not the size-only
  // fallback used before the first onLayout) AND every currently-visible
  // item's label has a real onLayout measurement (so `positioned` reflects
  // final, measured positions rather than the character-count estimate
  // standing in for it). Gates the canvas's own visible content (see the
  // JSX below) — nothing paints at a not-yet-correct position that then has
  // to visibly jump or animate into its real one; the canvas simply doesn't
  // render until it already knows where everything belongs, then fades in
  // once, already settled, rather than settling on screen.
  // Mirrors appliedInsetRef (declared further down, next to the effect that
  // sets it) into render-visible state — isReady needs to react to it, and a
  // plain ref mutation alone doesn't trigger the re-render that requires.
  const [insetSettled, setInsetSettled] = useState(false);
  const isReady =
    viewportSize !== null &&
    positioned.every(({ item }) => labelHeightsMap.has(item.id)) &&
    (bottomInset <= 0 || insetSettled);
  const minScale = useSharedValue(MIN_SCALE);
  const viewportWidth = viewportSize?.width ?? size;
  const viewportHeight = viewportSize?.height ?? size;
  const topInset = viewportHeight * TOP_INSET_RATIO;
  // The 440x440 content box's own top edge within the viewport — flex-centered,
  // per styles.viewport — needed to translate a dot's local y into an actual
  // on-screen position for the top-floor check below.
  const containerTop = (viewportHeight - size) / 2;
  // Feeds clusterCenteredTranslateY's own existing offset below — unchanged
  // from before this session, still governs the default, cluster-focused
  // view only.
  const verticalRestY = (topInset - bottomInset) / 2;
  // Where pinch-zoom should let the view come to rest once there's no pan
  // room left (i.e. at max zoom-out) — a distinct concern from the cluster
  // focus above, and NOT simply verticalRestY reused: this app's "Drifting
  // Up" sheet (bottomInset) is laid out taller than the heading/fade zone
  // (topInset), and mirroring verticalRestY's sign here pulled the resting
  // view further up toward the heading, shrinking the gap above the dots and
  // growing the one below — confirmed against a live device as the wrong
  // direction. Flipped sign instead: the dots should settle down into the
  // open room between the heading and the sheet, not compress against the
  // heading.
  const maxZoomOutRestY = (bottomInset - topInset) / 2;

  // The default camera frames the weighted cluster of actual items instead
  // of the radar's true geometric center — computed once from whatever items
  // are present when this component first mounts (a plain shared-value
  // initializer, not an effect), so it never fights the user's own panning
  // afterward. Same delta math RadarDot uses for its position transform:
  // shifting the already-scaled content so the focus point lands where the
  // container's true center would otherwise be. bottomInset is almost always
  // still 0 at this first render (the sheet hasn't measured itself yet) —
  // the effect below re-applies this once the real inset is known.
  const clusterFocus = getClusterFocus(positioned, center);
  const initialTranslateX = -(clusterFocus.x - center) * DEFAULT_SCALE;
  const initialTranslateY = clampToTopFloor(
    clusterCenteredTranslateY(clusterFocus.y, center, verticalRestY),
    positioned,
    center,
    containerTop,
    topInset,
  );

  const scale = useSharedValue(DEFAULT_SCALE);
  const startScale = useSharedValue(DEFAULT_SCALE);
  const translateX = useSharedValue(initialTranslateX);
  const translateY = useSharedValue(initialTranslateY);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  // Decoupled from `scale` itself (see pinchGesture below): tracks the same
  // interpolated fade continuously while a pinch is live, but — unlike
  // `scale`, which is free to rest at any zoom level the user releases at —
  // this always settles to a full 0 or 1 once the gesture ends, so the
  // label/dot crossfade never freezes mid-transition. 1 matches DEFAULT_SCALE
  // (fully labeled), consistent with scale's own initial value.
  const labelOpacity = useSharedValue(1);

  // Applies the inset-aware centering exactly once, the first time a real
  // (nonzero) sheet height arrives — not on every change, so it never fights
  // the user's own panning after that initial settle.
  const appliedInsetRef = useRef(false);

  // Recomputed on the UI thread every time `scale` changes (not just once at
  // layout time) — see computeLabelLayout. labelFootprints itself is cheap,
  // plain-JS, and rebuilt on every render, so it always reflects the latest
  // items/positions; the worklet closure below picks up the current value
  // each time this component re-renders (same pattern as the gesture
  // handlers), while scale-driven recomputation happens independently of
  // React re-renders entirely.
  const labelFootprints: LabelFootprint[] = positioned.map(({ item, x, y, attentionScore }) => ({
    id: item.id,
    x,
    y,
    attentionScore,
    textLength: item.text.length,
  }));
  const labelLayout = useDerivedValue(() => computeLabelLayout(labelFootprints, scale.value, center));

  // useLayoutEffect, not useEffect — this is what actually applies the
  // corrected camera position (translateX/Y, scale) before the isReady-gated
  // content above gets its first paint, not just before the *next* one.
  // React only guarantees a layout effect completes before the screen
  // updates; a plain effect is scheduled after that update already
  // happened, which left a real (if brief) window where isReady content
  // could paint once with the size=440 fallback-based camera before this
  // corrected it on a later frame.
  useLayoutEffect(() => {
    if (!viewportSize) return;
    const next = Math.max(MIN_SCALE, Math.max(viewportSize.width, viewportSize.height) / (2 * outerRingRadius));
    minScale.value = next;
    if (scale.value < next) {
      scale.value = next;
      startScale.value = next;
    }
    // Re-applies the top floor with the now-accurate viewport height (the
    // very first render above used a fallback height, before layout was
    // measured) — then the initial cluster-framed pan may still exceed the
    // freshly-measured (and possibly tighter) pan bound, so clamp it in
    // place too. Both no animation, same as the scale correction just above.
    // This bound is deliberately symmetric around 0, not verticalRestY — it's
    // a safety clamp on the cluster-focused position clusterCenteredTranslateY
    // already computed (which itself already leans on verticalRestY), not a
    // second place that should independently re-center around it. Shifting
    // this one too double-applies the offset and can clip a legitimate
    // cluster-focused target back toward it, which is what caused dots to
    // rest too close to the heading instead of centered against the sheet.
    const realTopInset = viewportSize.height * TOP_INSET_RATIO;
    const realContainerTop = (viewportSize.height - size) / 2;
    translateY.value = clampToTopFloor(translateY.value, positioned, center, realContainerTop, realTopInset);
    const boundX = maxPanFor(scale.value, outerRingRadius, viewportSize.width);
    const boundY = maxPanFor(scale.value, outerRingRadius, viewportSize.height);
    translateX.value = clampNum(translateX.value, -boundX, boundX);
    translateY.value = clampNum(translateY.value, -boundY, boundY);
    // positioned/center/size/bottomInset deliberately omitted — this should
    // only re-run when the viewport itself is (re)measured, not every time
    // items or the sheet height change (that would re-fight the user's own
    // panning after the initial settle, same reasoning as the bottomInset
    // effect below).
  }, [viewportSize, outerRingRadius, minScale, scale, startScale, translateX, translateY]);

  // Applied instantly (no withTiming), not animated — this used to animate
  // on the reasoning that the canvas was already visible by the time a late
  // bottomInset arrived, so a snap would look jarring. Now that isReady
  // (above) explicitly waits on insetSettled, this effect is guaranteed to
  // finish before the canvas is ever revealed in the first place — there's
  // nothing on screen yet for an animation to smooth over, and animating it
  // anyway only left a real, visible gap: isReady could flip true while this
  // withTiming still had most of its SETTLE_DURATION left to run, so the
  // canvas would fade in already mid-animation and visibly keep sliding for
  // however much of it remained. Confirmed via direct instrumentation across
  // both a cold launch and a logout→login remount — see the isReady
  // condition above for the other half of this fix.
  useEffect(() => {
    if (appliedInsetRef.current || bottomInset <= 0) return;
    appliedInsetRef.current = true;
    const target = clampToTopFloor(
      clusterCenteredTranslateY(clusterFocus.y, center, verticalRestY),
      positioned,
      center,
      containerTop,
      topInset,
    );
    // Symmetric around 0, not verticalRestY — same reasoning as the
    // viewportSize effect above: `target` already leans on verticalRestY via
    // clusterCenteredTranslateY, so this is just a safety clamp against the
    // pan bound, not a second place that should re-center around it.
    const boundY = maxPanFor(scale.value, outerRingRadius, viewportHeight);
    translateY.value = clampNum(target, -boundY, boundY);
    setInsetSettled(true);
  }, [bottomInset, topInset, verticalRestY, clusterFocus.y, center, outerRingRadius, viewportHeight, scale, translateY]);

  // Pans the camera onto whichever item was just Boosted/Lowered, at the
  // current zoom — Boost/Lower can move an item a long way (especially
  // across a band boundary), and the camera never otherwise follows on its
  // own, so a reposition landing outside the current pan/zoom framing would
  // look identical to the item vanishing. Same delta math as RadarDot's own
  // positionStyle/the screen-space helpers above, solved for the translate
  // that lands the target's screen position at the viewport's center;
  // clamped to the same pan bounds the drag gesture itself respects.
  useEffect(() => {
    if (!followSignal) return;
    const target = positioned.find((p) => p.item.id === followSignal.id);
    if (!target) return;
    const containerLeft = (viewportWidth - size) / 2;
    const s = scale.value;
    const tx = viewportWidth / 2 - (containerLeft + center + (target.x - center) * s);
    const ty = viewportHeight / 2 - (containerTop + center + (target.y - center) * s);
    const boundX = maxPanFor(s, outerRingRadius, viewportWidth);
    const boundY = maxPanFor(s, outerRingRadius, viewportHeight);
    translateX.value = withTiming(clampNum(tx, -boundX, boundX), { duration: SETTLE_DURATION, easing: SETTLE_EASING });
    translateY.value = withTiming(clampNum(ty, maxZoomOutRestY - boundY, maxZoomOutRestY + boundY), {
      duration: SETTLE_DURATION,
      easing: SETTLE_EASING,
    });
    // Only the signal itself should retrigger this — positioned/scale/etc.
    // are read for their current value at the moment of the interaction, not
    // tracked as ongoing dependencies (that would re-fight the user's own
    // panning afterward, same reasoning as the other camera effects here).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followSignal]);

  function handleViewportLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    setViewportSize({ width, height });
  }

  const pinchGesture = Gesture.Pinch()
    .onStart(() => {
      startScale.value = scale.value;
    })
    .onUpdate((event) => {
      scale.value = dampenOverflow(startScale.value * event.scale, minScale.value, MAX_SCALE);
      // Tracks continuously while the gesture is live — this is the expected,
      // map-style crossfade as the user actively pinches.
      labelOpacity.value = interpolate(scale.value, [minScale.value, LABEL_FADE_START], [0, 1], Extrapolation.CLAMP);
    })
    .onEnd(() => {
      if (scale.value > MAX_SCALE || scale.value < minScale.value) {
        scale.value = withTiming(clampNum(scale.value, minScale.value, MAX_SCALE), {
          duration: SETTLE_DURATION,
          easing: SETTLE_EASING,
        });
      }
      // Release can land scale anywhere between minScale and DEFAULT_SCALE —
      // a legitimate resting zoom level, unlike opacity, which is a binary
      // labeled/dots-only state. Snap it the rest of the way to whichever end
      // is closer instead of leaving the crossfade frozen mid-transition.
      const releasedOpacity = interpolate(scale.value, [minScale.value, LABEL_FADE_START], [0, 1], Extrapolation.CLAMP);
      labelOpacity.value = withTiming(releasedOpacity >= 0.5 ? 1 : 0, {
        duration: LABEL_FADE_SNAP_DURATION,
        easing: SETTLE_EASING,
      });
    });

  // Pan bound is derived from the same content-radius/viewport numbers as
  // minScale, evaluated live against the current zoom — so pinch-zoom-out
  // and pan share one boundary instead of two independently-tuned ones.
  const panGesture = Gesture.Pan()
    .onStart(() => {
      startX.value = translateX.value;
      startY.value = translateY.value;
    })
    .onUpdate((event) => {
      const boundX = maxPanFor(scale.value, outerRingRadius, viewportWidth);
      const boundY = maxPanFor(scale.value, outerRingRadius, viewportHeight);
      translateX.value = dampenOverflow(startX.value + event.translationX * PAN_SENSITIVITY, -boundX, boundX);
      translateY.value = dampenOverflow(
        startY.value + event.translationY * PAN_SENSITIVITY,
        maxZoomOutRestY - boundY,
        maxZoomOutRestY + boundY,
      );
    })
    .onEnd((event) => {
      const boundX = maxPanFor(scale.value, outerRingRadius, viewportWidth);
      const boundY = maxPanFor(scale.value, outerRingRadius, viewportHeight);
      if (translateX.value > boundX || translateX.value < -boundX) {
        translateX.value = withTiming(clampNum(translateX.value, -boundX, boundX), {
          duration: SETTLE_DURATION,
          easing: SETTLE_EASING,
        });
      } else {
        translateX.value = withDecay({ velocity: event.velocityX * PAN_SENSITIVITY, clamp: [-boundX, boundX] });
      }
      const minY = maxZoomOutRestY - boundY;
      const maxY = maxZoomOutRestY + boundY;
      if (translateY.value > maxY || translateY.value < minY) {
        translateY.value = withTiming(clampNum(translateY.value, minY, maxY), {
          duration: SETTLE_DURATION,
          easing: SETTLE_EASING,
        });
      } else {
        translateY.value = withDecay({ velocity: event.velocityY * PAN_SENSITIVITY, clamp: [minY, maxY] });
      }
    });

  const composedGesture = Gesture.Simultaneous(pinchGesture, panGesture);

  const ringsAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={composedGesture}>
      <View style={styles.viewport} onLayout={handleViewportLayout}>
        {isReady && (
          <Animated.View
            entering={FadeIn.duration(CONTENT_FADE_IN_DURATION)}
            style={[styles.container, { width: size, height: size }]}
          >
            <Animated.View style={[styles.ringsLayer, ringsAnimatedStyle]}>
              {ringRadii.map((ringRadius, i) => (
                <RadarRing key={`ring-${i}`} radius={ringRadius} center={center} scale={scale} />
              ))}
            </Animated.View>
            {positioned.map(({ item, x, y }) => (
              <RadarDot
                key={item.id}
                item={item}
                x={x}
                y={y}
                center={center}
                scale={scale}
                translateX={translateX}
                translateY={translateY}
                labelLayout={labelLayout}
                labelOpacity={labelOpacity}
                onPress={() => onItemPress?.(item)}
              />
            ))}
          </Animated.View>
        )}
        {/* Invisible, off-screen mirrors of each label — same font/width as
            the real thing, purely so onLayout can report the true rendered
            height (line count, emoji width, actual font metrics) back into
            layoutRadarItems for the next render, instead of the character-
            count estimate it has to use before this fires. Not pointer-
            reachable and never painted. */}
        {positioned.map(({ item }) => (
          <Text
            key={`measure-${item.id}`}
            style={[styles.label, styles.labelMeasurer]}
            pointerEvents="none"
            onLayout={(event) => handleLabelMeasured(item.id, event.nativeEvent.layout.height)}
          >
            {item.text}
          </Text>
        ))}
      </View>
    </GestureDetector>
  );
}

// Memoized so a parent re-render that doesn't actually change any of
// Radar's own props (e.g. Home re-rendering because the item detail sheet's
// context value changed identity, or because of an unrelated state update
// elsewhere) doesn't re-execute this component's body at all — `items`
// itself is compared by reference here (React.memo's default shallow
// check), which is coarser than itemsSignature above but still skips the
// large majority of irrelevant re-renders; itemsSignature is what actually
// gates the expensive layout recompute for the cases where `items` does
// get a new array reference with unchanged content (e.g. ItemsProvider's
// refreshItems always builds a fresh array from storage).
export default memo(Radar);

const styles = StyleSheet.create({
  viewport: {
    flex: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    position: 'relative',
  },
  ringsLayer: {
    ...StyleSheet.absoluteFillObject,
  },
  ring: {
    position: 'absolute',
    backgroundColor: 'transparent',
    // borderWidth is animated per-ring (see RadarRing) so it stays a
    // constant on-screen weight regardless of zoom, rather than scaling up
    // with the ringsLayer's transform. Figma spec calls for 2px, thinned
    // slightly further on review (RING_BORDER_WIDTH). 2.5% opacity stroke —
    // extremely faint, no fill. Deliberately lighter than the shared `muted`
    // token since these are structural distance guides, not secondary
    // text/decorative elements.
    borderColor: 'rgba(0, 0, 0, 0.025)',
  },
  itemWrap: {
    position: 'absolute',
    // Sized for the widest a label can ever grow to (see labelStyle/RadarDot)
    // — the label Text itself carries the real, live width via an animated
    // style, LABEL_WIDTH by default.
    width: LABEL_MAX_WIDTH,
  },
  itemPressable: {
    alignItems: 'center',
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    backgroundColor: colors.black,
    marginBottom: 4,
  },
  label: {
    ...typography.bodySm,
    color: colors.text,
    textAlign: 'center',
  },
  labelMeasurer: {
    position: 'absolute',
    width: LABEL_WIDTH,
    left: -9999,
    top: -9999,
    opacity: 0,
  },
});
