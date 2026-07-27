// Composes the drift engine + polar coordinate mapping into final on-screen
// positions for the Radar. Dormant items never make it onto the canvas at
// all (per CLAUDE.md: "hidden unless resurfaced" — they still exist in
// storage and any future full-list view, just not drawn here), and the
// remaining visible set is capped to the top MAX_VISIBLE_ITEMS by
// attentionScore so a large backlog doesn't overwhelm the canvas.
//
// Collision avoidance is a HARD constraint, not best-effort: no label may
// ever visually intersect another label, another item's dot, or the canvas's
// own edge. Character-count-based estimates aren't accurate enough to
// guarantee that (emoji and real font metrics throw them off), so this takes
// real, rendered label heights from the caller (Radar.tsx measures each
// label via onLayout) and resolves collisions against those — falling back
// to the old character-count estimate only for labels that haven't been
// measured yet (e.g. the first frame after mount, before onLayout has
// fired). Resolution is two-stage per offending item: nudge its angle first
// (radius always stays true to attentionScore otherwise); only if that can't
// clear things does a radius adjustment kick in. For a label-label/label-dot
// collision that radius adjustment stays clamped to the item's own band, so
// it never crosses into a neighboring one; for a label clipped at the canvas
// edge, band adherence is deliberately overridden — an unreadable, cut-off
// label is worse than one that's temporarily drifted shallower than its band
// would normally place it. Radar.tsx's live, zoom-dependent label
// widen/hide system stays in place on top of this as a last-resort safety
// net for extreme zoom levels.

import { polarToScreen, stableUnitForId, type Point } from './coordinates';
import { computeDrift, HIGH_BAND, LOW_BAND, MEDIUM_BAND } from './drift';
import type { Item } from './types';

export const DOT_SIZE = 10;
// Default label box. Bumped up from an earlier, tighter 96 — at that width
// even short/medium titles were wrapping a line sooner than the visual
// column really needed to force.
export const LABEL_WIDTH = 120;
// Ceiling a label may grow to, and only for one reason: resolving a live
// collision with a neighboring label by wrapping to fewer (so shorter)
// lines. Never used to just give a label more breathing room on its own —
// see computeLabelLayout in Radar.tsx, which only reaches for this when the
// default width is what's causing an actual overlap.
export const LABEL_MAX_WIDTH = 168;
// Increment tried when searching, live, for the minimal width between
// LABEL_WIDTH and LABEL_MAX_WIDTH that clears a given collision — small
// enough to land close to the true minimum without an expensive search.
export const LABEL_WIDTH_STEP = 12;
export const EDGE_MARGIN = 28; // keeps dots/labels off the container edge

// Only the top N items by attentionScore ever render on the radar canvas —
// anything beyond this simply isn't drawn (not hidden via opacity, not
// placed off-screen). Everything still exists in storage and will surface
// in the future full list view; this is purely about not overwhelming the
// canvas. Recomputed on every layout pass, so it always tracks whatever
// currently has the highest scores (Boost/Lower, drift ticks, etc. all flow
// through here already since they trigger a normal re-render). Lowered from
// 15 — a modest cut to the collision resolver's worst-case workload (fewer
// items sharing a band means less pairwise checking, and shallower same-band
// packing on the tight cases that don't converge within the iteration cap —
// see MAX_RESOLUTION_ITERATIONS), on top of it just being a calmer number of
// simultaneous demands on attention to begin with.
const MAX_VISIBLE_ITEMS = 12;

// Gaps between rings, as a multiple of the original uniform spacing
// (ringBaseRadius / RING_COUNT). The first two gaps stay at exactly that
// original spacing, so the center — where HIGH-attention items cluster —
// looks the same as the old even spacing; only the outer gaps grow, giving
// low-attention items further out progressively more room to spread.
// A handful of rings, not an ever-extending grid — the default view is
// zoomed in (see Radar's DEFAULT_SCALE) and doesn't need to fit everything at
// once. Zooming out to the radar's minimum scale reveals the full ring set;
// there's nothing further out than that.
const RING_GAP_WEIGHTS = [1, 1, 1.3, 1.8, 2.5];
export const RING_COUNT = RING_GAP_WEIGHTS.length;

export function getRingRadii(maxRadius: number): number[] {
  const baseGap = maxRadius / RING_COUNT;
  let radius = 0;
  return RING_GAP_WEIGHTS.map((weight) => {
    radius += baseGap * weight;
    return radius;
  });
}

export interface RadarLayoutItem {
  item: Item;
  x: number;
  y: number;
  driftDistance: number;
  // Exposed so Radar.tsx can rank colliding labels by priority — label
  // visibility itself is a live, zoom-dependent decision made there (see
  // checkLabelCollisions), not a one-time static pass here, since two
  // labels' actual on-screen distance changes continuously as the user
  // pinches (dots spread apart with zoom; a pair that collides zoomed out
  // may not once zoomed in).
  attentionScore: number;
}

type BandName = 'HIGH' | 'MEDIUM' | 'LOW';

interface Placement {
  item: Item;
  radius: number;
  angle: number;
  attentionScore: number;
  // Pixel radius bounds of this item's own band — a radius-stage nudge (see
  // resolveHardCollisions) is always clamped to this range, so it can never
  // cross into a neighboring band's territory.
  bandMinRadius: number;
  bandMaxRadius: number;
}

const ANGLE_NUDGE_STEP = (5 * Math.PI) / 180;
const MAX_NUDGE_ATTEMPTS = 72; // 72 * 5° = 360°, a full lap as an absolute ceiling

// Estimated on-screen half-width of a label's text box (the static default,
// not Radar.tsx's live per-zoom widen/hide result). Used as a fallback only
// — see makeHeightLookup — for any label the caller hasn't measured yet.
const LABEL_HALF_WIDTH = LABEL_WIDTH / 2;

// Emoji glyphs render noticeably wider than the average Latin glyph this
// estimate (LABEL_AVG_CHAR_WIDTH) is based on — undercounting them would
// make a real title wrap, and so grow taller, sooner on screen than this
// predicts. Each matched emoji is counted an extra time toward the estimated
// line count, roughly doubling its width contribution — conservative, not
// pixel-exact, same spirit as the rest of this heuristic.
const EMOJI_PATTERN = /\p{Extended_Pictographic}/gu;

function estimateLabelLines(text: string): number {
  const emojiCount = (text.match(EMOJI_PATTERN) ?? []).length;
  const effectiveLength = text.length + emojiCount;
  const charsPerLine = Math.max(1, Math.floor(LABEL_WIDTH / LABEL_AVG_CHAR_WIDTH));
  return Math.max(1, Math.ceil(effectiveLength / charsPerLine));
}

function estimatedLabelHeight(text: string): number {
  return estimateLabelLines(text) * LABEL_LINE_HEIGHT;
}

// Real measured heights (from Radar.tsx's onLayout on each label, keyed by
// item id) take priority; the character-count estimate only fills in for
// whatever hasn't been measured yet (typically just the first frame or two
// after mount, before onLayout has had a chance to fire).
function makeHeightLookup(placements: Placement[], measured: Map<string, number>): (id: string) => number {
  const textById = new Map(placements.map((p) => [p.item.id, p.item.text]));
  return (id: string) => measured.get(id) ?? estimatedLabelHeight(textById.get(id) ?? '');
}

export const LABEL_LINE_HEIGHT = 18; // matches typography.bodySm
export const LABEL_AVG_CHAR_WIDTH = 7.2; // Haskoy Bold @ 13px, rough average
export const LABEL_TOP_OFFSET = DOT_SIZE / 2 + 4; // dot's own radius + its marginBottom, before the label starts

// Small clearance kept around every dot — a label may sit close to a dot
// it doesn't belong to, but never close enough to visually merge with it.
export const DOT_CLEARANCE = 14;

// Each outer iteration resolves exactly one violation (or gives up on it for
// this round). A layout that's genuinely infeasible (e.g. several same-band
// items with wide labels squeezed into a shallow radius range — see
// findClearingPlacement) will exhaust WHATEVER this is set to without ever
// converging, since no iteration count fixes a packing that has no valid
// solution to find — so raising it doesn't help those cases, it just makes
// them cost more before falling back to the existing hide mechanism with the
// same end result either way. Profiling against real ~15-item data (see
// components/Radar.tsx's memoization, added alongside this) found the
// resolver regularly running the full budget on hard layouts even after
// precomputing the (previously-redundant, trig-heavy) per-candidate rect
// checks below — burning 200 iterations at the optimized per-iteration cost
// still cost noticeably more than necessary for a single Boost tap to feel
// instant. Genuinely resolvable cases converge in a small fraction of this;
// this is sized to stay comfortably above that with margin, not to make an
// infeasible case succeed by brute force.
const MAX_RESOLUTION_ITERATIONS = 80;
const RADIUS_NUDGE_STEP = 10;

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function placementPoint(p: Placement, center: number): Point {
  return polarToScreen(center, center, p.radius, p.angle);
}

function placementLabelRect(p: Placement, center: number, height: number): Rect {
  const { x, y } = placementPoint(p, center);
  const top = y + LABEL_TOP_OFFSET;
  return { left: x - LABEL_HALF_WIDTH, right: x + LABEL_HALF_WIDTH, top, bottom: top + height };
}

function placementDotRect(p: Placement, center: number): Rect {
  const { x, y } = placementPoint(p, center);
  const half = DOT_SIZE / 2 + DOT_CLEARANCE;
  return { left: x - half, right: x + half, top: y - half, bottom: y + half };
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// Fixed inset from the canvas's own edge no label may cross — a third
// "collider" alongside label-label and label-dot, this one against the
// canvas bounds themselves rather than another item. EDGE_MARGIN already
// keeps each *dot* off the edge, but a label extends well past its dot (up
// to LABEL_HALF_WIDTH sideways, its full measured height below), so a dot
// that's comfortably inside EDGE_MARGIN can still leave its label poking
// past the canvas edge, especially near the outer bands where dots sit
// closest to it.
//
// This — like everything else in this module — is a CANVAS-local bound,
// checked against the untransformed [0, size] coordinate space. It has
// nothing to do with the device screen or the live pinch/pan/zoom transform
// Radar.tsx applies on top of this layout at render time; this module stays
// entirely unaware of that transform, on purpose (see the LOW-band radius
// cap below for why "zoom-aware" edge clamping was tried and reverted).
const SCREEN_SAFE_MARGIN = 18;

function withinScreenBounds(p: Placement, center: number, height: number, size: number): boolean {
  const rect = placementLabelRect(p, center, height);
  return (
    rect.left >= SCREEN_SAFE_MARGIN &&
    rect.right <= size - SCREEN_SAFE_MARGIN &&
    rect.top >= SCREEN_SAFE_MARGIN &&
    rect.bottom <= size - SCREEN_SAFE_MARGIN
  );
}

// The largest radius a LOW-band item can sit at, AT ITS OWN ASSIGNED ANGLE,
// before its label's bounding box would cross the canvas's true outer bound
// (with SCREEN_SAFE_MARGIN). LOW is the only band capped this way — HIGH and
// MEDIUM's own band.max already keep them well inside the canvas. This is a
// preventive cap on where a dot is ever placed, applied once during layout
// (see the `placements` construction below) — not the same thing as
// withinScreenBounds above, which reactively pulls an already-placed item
// back in after the fact. A one-time, zoom-independent constraint evaluated
// purely in this module's own canvas-local coordinate space: nothing about
// the live pinch/pan/zoom transform Radar.tsx applies at render time factors
// in here (a zoom/pan-aware version of edge clamping was tried directly in
// Radar.tsx and reverted — it hid labels for items nowhere near the canvas's
// real edge, just because zoom made them appear close to the current
// viewport's edge, which isn't what this guards against).
//
// Computed per item's own angle, not a single worst-case-at-any-angle
// scalar — a dot sitting near the horizontal axis is genuinely tighter on
// width than one sitting near the vertical axis is on height, and most
// angles (per assignEvenAngles's full 360° spread across the band) aren't
// anywhere near either axis. Solved directly from the same left/right/top/
// bottom bounds withinScreenBounds checks: each is a linear function of
// radius at a fixed angle, so the tightest one determines the cap.
function maxSafeLowBandRadius(angle: number, labelHeight: number, center: number): number {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // How far the label can extend from center before crossing the right/left
  // edge (symmetric, since the label is horizontally centered on the dot),
  // the bottom edge (label extends downward from the dot by
  // LABEL_TOP_OFFSET then its own height), or the top edge (the dot itself
  // moving up toward the canvas's top edge as radius grows at an
  // upward-pointing angle — looser than the other two since nothing but
  // LABEL_TOP_OFFSET is subtracted, but still a real bound, not always
  // slack: at radius near this band's uncapped max, it can bind before the
  // canvas edge does).
  const widthLimit = center - SCREEN_SAFE_MARGIN - LABEL_HALF_WIDTH;
  const bottomLimit = center - SCREEN_SAFE_MARGIN - LABEL_TOP_OFFSET - labelHeight;
  const topLimit = center - SCREEN_SAFE_MARGIN + LABEL_TOP_OFFSET;
  let maxRadius = Infinity;
  if (cos !== 0) maxRadius = Math.min(maxRadius, widthLimit / Math.abs(cos));
  if (sin > 0) maxRadius = Math.min(maxRadius, bottomLimit / sin);
  else if (sin < 0) maxRadius = Math.min(maxRadius, topLimit / -sin);
  return Math.max(0, maxRadius);
}

// Checks both required intersection kinds for a pair at once: their labels
// against each other, and each one's label against the other's dot.
function placementsCollide(a: Placement, b: Placement, center: number, heightOf: (id: string) => number): boolean {
  const aLabel = placementLabelRect(a, center, heightOf(a.item.id));
  const bLabel = placementLabelRect(b, center, heightOf(b.item.id));
  if (rectsOverlap(aLabel, bLabel)) return true;
  const aDot = placementDotRect(a, center);
  const bDot = placementDotRect(b, center);
  if (rectsOverlap(aLabel, bDot)) return true;
  if (rectsOverlap(bLabel, aDot)) return true;
  return false;
}

// A candidate search (see findClearingPlacement) checks a single moving
// target against the same, unmoving set of other placements up to a couple
// thousand times in the worst case — recomputing each *other*'s label/dot
// rect from its polar (radius, angle) coordinates via trig on every one of
// those checks was pure waste, since none of the others move during a
// single search. Precomputing each other's rects once up front and reusing
// them turns that from "trig + rect math, thousands of times" into "trig
// once per other, rect math thousands of times" — same results (nothing
// about which positions are accepted changes), just without redoing work
// on values that were already known.
interface OtherRects {
  label: Rect;
  dot: Rect;
}

function precomputeOtherRects(others: Placement[], center: number, heightOf: (id: string) => number): OtherRects[] {
  return others.map((other) => ({
    label: placementLabelRect(other, center, heightOf(other.item.id)),
    dot: placementDotRect(other, center),
  }));
}

// The single, unified acceptance test every candidate position — whatever
// prompted the search for one — must pass: on-screen AND clear of every
// other placement. Checking these together, not as two separate passes
// (one that only cares about bounds, another that only cares about
// neighbors), is the difference between a fix and an infinite fight: a
// bounds-only fix can walk an item to an angle that's back on-screen but now
// overlaps a neighbor, and a neighbor-only fix can walk it right back off
// the edge to get clear of that neighbor — each pass "succeeding" while
// undoing the other, forever. A position is only ever accepted here if it
// satisfies both at once. Takes the *other* side precomputed (see above) —
// only `target`'s own rects are computed fresh, since target is the only
// thing that actually changes between calls within one search.
function isFullyValidAgainst(
  target: Placement,
  otherRects: OtherRects[],
  center: number,
  heightOf: (id: string) => number,
  size: number,
): boolean {
  const targetHeight = heightOf(target.item.id);
  const targetLabel = placementLabelRect(target, center, targetHeight);
  if (
    targetLabel.left < SCREEN_SAFE_MARGIN ||
    targetLabel.right > size - SCREEN_SAFE_MARGIN ||
    targetLabel.top < SCREEN_SAFE_MARGIN ||
    targetLabel.bottom > size - SCREEN_SAFE_MARGIN
  ) {
    return false;
  }
  const targetDot = placementDotRect(target, center);
  for (const other of otherRects) {
    if (rectsOverlap(targetLabel, other.label)) return false;
    if (rectsOverlap(targetLabel, other.dot)) return false;
    if (rectsOverlap(other.label, targetDot)) return false;
  }
  return true;
}

// Scans in the placements' own fixed order (already sorted by attentionScore
// descending before this runs), looking for either kind of violation an
// item can have — off-screen, or colliding with a lower-priority neighbor.
// A higher-priority item is never itself picked as the one to move for a
// *pairwise* collision (i in the pair below is always the earlier, higher-
// scored one; only j, the later/lower one, is returned as the mover) — but
// screen bounds bind everyone equally regardless of priority, so any item,
// even the single highest-priority one, can be flagged and moved to get
// back on screen. `skip` lets a caller defer items that have already had —
// and failed — a resolution attempt this round, so one hopeless case can't
// monopolize every remaining iteration while other, resolvable ones sit
// untouched.
function findViolation(
  placements: Placement[],
  center: number,
  heightOf: (id: string) => number,
  size: number,
  skip: Set<string>,
): Placement | null {
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (skip.has(p.item.id)) continue;
    if (!withinScreenBounds(p, center, heightOf(p.item.id), size)) return p;
  }
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      if (skip.has(placements[j].item.id)) continue;
      if (placementsCollide(placements[i], placements[j], center, heightOf)) return placements[j];
    }
  }
  return null;
}

// The actual search: try the item's current angle and radius first (the
// cheap, common case — often nothing needs to move at all), then walk the
// angle a full lap around its current radius, then walk the radius outward
// and inward (clamped to [radiusMin, radiusMax]) re-running a full angle
// sweep at *each* candidate radius rather than just the original one. That
// last part matters: two same-band items sitting at small, close radii can
// be geometrically unable to clear at any angle — the maximum possible
// separation between two points at radii r1 and r2 is their sum, r1+r2
// (diametrically opposite); if that's still less than the combined label
// half-widths, no angle at those radii works, full stop. A solution can
// need a different radius AND a different angle together, and searching
// each independently while holding the other fixed can miss a combined
// solution that does exist. Every candidate is checked with isFullyValidAgainst,
// so whatever this returns true on is guaranteed clear of both the canvas
// edge and every other item at once — never just one. Restores the
// original radius/angle if nothing in range works, leaving the decision to
// the next resolution pass (or, if iterations run out, to the dev-mode
// warning).
function findClearingPlacement(
  target: Placement,
  others: Placement[],
  center: number,
  heightOf: (id: string) => number,
  size: number,
  radiusMin: number,
  radiusMax: number,
): boolean {
  const originalRadius = target.radius;
  const originalAngle = target.angle;
  // `others` don't move for the duration of this search — computed once,
  // not on every one of the (potentially ~1000+) candidate checks below.
  const otherRects = precomputeOtherRects(others, center, heightOf);

  const searchAngleAt = (radius: number): boolean => {
    target.radius = radius;
    target.angle = originalAngle;
    if (isFullyValidAgainst(target, otherRects, center, heightOf, size)) return true;
    for (let attempt = 0; attempt < MAX_NUDGE_ATTEMPTS; attempt++) {
      target.angle += ANGLE_NUDGE_STEP;
      if (isFullyValidAgainst(target, otherRects, center, heightOf, size)) return true;
    }
    return false;
  };

  if (searchAngleAt(originalRadius)) return true;

  // Sized to the actual [radiusMin, radiusMax] range being searched, not a
  // flat constant — a fixed step count that comfortably covers a ~90px
  // band range falls well short of reaching radiusMin for a bounds fix
  // starting near the canvas's outer edge (originalRadius can be up to
  // ~260px there), silently giving up partway through the walk instead of
  // ever actually reaching the guaranteed-safe radiusMin.
  const attempts = Math.max(
    Math.ceil((radiusMax - originalRadius) / RADIUS_NUDGE_STEP),
    Math.ceil((originalRadius - radiusMin) / RADIUS_NUDGE_STEP),
  );
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const outward = Math.min(radiusMax, originalRadius + attempt * RADIUS_NUDGE_STEP);
    if (outward !== originalRadius && searchAngleAt(outward)) return true;

    const inward = Math.max(radiusMin, originalRadius - attempt * RADIUS_NUDGE_STEP);
    if (inward !== originalRadius && searchAngleAt(inward)) return true;
  }

  target.radius = originalRadius;
  target.angle = originalAngle;
  return false;
}

// The hard-constraint pass: repeatedly finds the first violation (bounds or
// pairwise, bounds checked first — a cut-off label is a worse failure than
// one sitting close to a neighbor) and resolves it against the unified
// isFullyValidAgainst check above, re-running the full scan from scratch after
// every single adjustment — not a single one-shot pass — until nothing's
// left or MAX_RESOLUTION_ITERATIONS is hit. Mutates `placements` in place.
// A bounds fix is allowed to pull radius all the way in to 0 (never
// outward — moving further from center only makes edge-clipping worse, and
// dead center is always on-screen for any label size this app uses, so
// there's always a valid fallback), deliberately overriding the item's own
// band range: an unreadable, cut-off label is worse than one that's
// temporarily drifted shallower than its band would normally place it. A
// pairwise fix stays clamped to the item's own band throughout. Returns
// whether every violation was actually cleared, so the caller can warn
// (dev-only) if the layout still has one left when the budget runs out.
// Iteration count is returned (not just the converged/didn't-converge bool)
// purely so the dev-only average logged in layoutRadarItems below can catch
// the resolver regularly doing real, expensive work — the 200-iteration cap
// is a safety net for genuinely hard cases, not a number this should
// normally get anywhere near; if the logged average creeps up, that's a
// signal the resolver's approach needs to get cheaper, not that the cap
// needs to grow again.
function resolveHardCollisions(
  placements: Placement[],
  center: number,
  heightOf: (id: string) => number,
  size: number,
): { converged: boolean; iterations: number } {
  const failed = new Set<string>();
  for (let iteration = 0; iteration < MAX_RESOLUTION_ITERATIONS; iteration++) {
    const target = findViolation(placements, center, heightOf, size, failed);
    if (!target) {
      if (failed.size === 0) return { converged: true, iterations: iteration };
      // Only previously-failed items remain — give them one more shot now
      // that everything else has settled into its final spot.
      failed.clear();
      continue;
    }
    const others = placements.filter((p) => p !== target);
    const isBoundsViolation = !withinScreenBounds(target, center, heightOf(target.item.id), size);
    const resolved = isBoundsViolation
      ? findClearingPlacement(target, others, center, heightOf, size, 0, target.radius)
      : findClearingPlacement(target, others, center, heightOf, size, target.bandMinRadius, target.bandMaxRadius);
    if (!resolved) failed.add(target.item.id);
  }
  return {
    converged: findViolation(placements, center, heightOf, size, new Set()) === null,
    iterations: MAX_RESOLUTION_ITERATIONS,
  };
}

// Dev-only rolling stats for the line above — logged every N calls (not
// every single one, which would just spam the console on every keystroke of
// unrelated typing) so a real trend is visible without drowning it out.
let devIterationSum = 0;
let devIterationCalls = 0;
const DEV_LOG_EVERY_N_CALLS = 20;

const BAND_RANGE: Record<BandName, { min: number; max: number }> = {
  HIGH: HIGH_BAND,
  MEDIUM: MEDIUM_BAND,
  LOW: LOW_BAND,
};

// Position WITHIN a band is rank-relative, not each item's own absolute
// score mapped straight to a radius — band MEMBERSHIP (which third an item
// lands in) still comes entirely from its own absolute attentionScore
// crossing the existing thresholds (mapScoreToAttentionState, unchanged);
// only the exact radius inside that band responds to how the item currently
// ranks against its band-mates. Rank 0 (highest score in the band) sits at
// the band's inner edge; the lowest-ranked sits at the outer edge; others
// spread evenly between. A single item in a band sits at its midpoint. This
// is why an item's radius can shift even when its own score didn't change —
// a neighbor entering, leaving, or crossing it in score reorders the ranks.
// Deterministic and side-effect free: nothing here ever appends a
// DriftEvent, so a pure rank shift (or a collision-avoidance nudge) never
// produces a misleading Activity log entry (see boostItem/lowerItem/
// refreshItemDrift in lib/drift.ts — none of them touch or depend on this).
// A maxed-out rank-0 HIGH-band item would otherwise land at driftDistance
// 0 — exactly on top of the center point. A point sitting exactly at the
// center has no room around it for label collision avoidance to work with
// (a zero-radius circle has zero circumference), so floor the distance just
// off center instead. Only ever binds for HIGH_BAND's own min (0); MEDIUM
// and LOW's band minimums already clear it comfortably.
//
// Folded into the interpolation's own lower bound (effectiveMin below)
// rather than applied as a plain post-hoc clamp on the result — a plain
// `Math.max(MIN_DRIFT_DISTANCE, ...)` clamp collapses every rank whose raw,
// unfloored distance falls under the floor onto the exact same floored
// value (in a 5-item HIGH band, ranks 0 AND 1 both land at driftDistance
// 0.12 — identical radii), and no angle can separate two same-radius items
// once that radius is small enough that a label's own half-width exceeds
// it: at radius 32 with a 60px label half-width, even two items placed at
// perfectly opposite angles (as far apart as the same radius allows) still
// land only 64px apart center-to-center, well inside the 120px their
// labels alone need. Interpolating from effectiveMin instead means only
// rank 0 ever sits at the floor — every other rank still gets a strictly
// larger, distinct radius, so the collision system starts from a
// fundamentally separable layout instead of fighting an already-collapsed
// one.
const MIN_DRIFT_DISTANCE = 0.12;

function rankBasedDistance(rank: number, bandSize: number, band: { min: number; max: number }): number {
  const effectiveMin = Math.max(band.min, MIN_DRIFT_DISTANCE);
  if (bandSize <= 1) return (effectiveMin + band.max) / 2;
  const t = rank / (bandSize - 1);
  return effectiveMin + t * (band.max - effectiveMin);
}

// How far a slice's jitter can push an item off its exact evenly-spaced
// center, as a fraction of the slice's own width — enough to avoid a
// robotic, perfectly-gridded look, never enough to let one item's jitter
// reach into a neighboring slice.
const ANGLE_JITTER_FRACTION = 0.3;

// Each band's slice grid starts at a different angle rather than all three
// starting at 0° — otherwise a HIGH item and a MEDIUM item can land at (or
// very near) the same angle as each other, just at different radii, putting
// their labels on the same radial line stacked outward from center. Fixed,
// not derived from any one band's own item count (which varies band to
// band and render to render), so it can't coincidentally realign with a
// particular band size; the exact values just need to be well clear of 0°
// and of each other for the handful of items (~5) any one band typically
// holds.
const BAND_ANGLE_OFFSET_DEG: Record<BandName, number> = { HIGH: 0, MEDIUM: 30, LOW: 60 };

// Independent per-item hashes (the old approach) draw each angle from the
// full circle with no awareness of one another — with as few as ~15 points
// that clusters unevenly far more often than it spreads out (the same
// reason a small batch of random dots on a page tends to leave visible
// gaps and clumps). This instead divides the full circle into exactly as
// many slices as the band has items, assigns one item to each slice
// (starting at that band's own offset — see BAND_ANGLE_OFFSET_DEG), and
// only then jitters within that slice — guaranteeing baseline separation
// across the whole 360° regardless of sample size, while the jitter keeps
// it from reading as a mechanical grid. Order is by item id, not score/rank
// — unlike radius, an item's angle slice should stay put across ordinary
// score fluctuations and only actually change when it crosses into a
// different band (a real, visible event worth animating), not on every
// minor rank reshuffle within one.
function assignEvenAngles<T extends { item: Item }>(group: T[], offsetDeg: number): Map<string, number> {
  const angleById = new Map<string, number>();
  if (group.length === 0) return angleById;
  const ordered = [...group].sort((a, b) => a.item.id.localeCompare(b.item.id));
  const sliceWidth = (2 * Math.PI) / ordered.length;
  const offset = (offsetDeg * Math.PI) / 180;
  ordered.forEach((entry, index) => {
    const sliceCenter = index * sliceWidth + sliceWidth / 2 + offset;
    const jitter = (stableUnitForId(entry.item.id) * 2 - 1) * ANGLE_JITTER_FRACTION * sliceWidth;
    angleById.set(entry.item.id, sliceCenter + jitter);
  });
  return angleById;
}

// `labelHeights` — real, onLayout-measured label heights keyed by item id,
// from Radar.tsx. Optional and defaults to empty: the very first layout pass
// after mount (or after a brand new item appears) necessarily runs before
// any measurement has landed, and falls back to the character-count
// estimate for whatever isn't in the map yet — see makeHeightLookup. Once
// measurements arrive, a re-render with the fuller map re-resolves
// collisions against real dimensions; RadarDot's existing x/y tween (see
// components/Radar.tsx) smooths over the difference rather than jumping.
export function layoutRadarItems(
  items: Item[],
  size: number,
  now: Date = new Date(),
  labelHeights: Map<string, number> = new Map(),
): RadarLayoutItem[] {
  const center = size / 2;
  const ringBaseRadius = center - EDGE_MARGIN;
  const ringRadii = getRingRadii(ringBaseRadius);
  const outerRingRadius = ringRadii[ringRadii.length - 1];
  // Dots/labels use the canvas's true visual extent — the outermost ring's
  // own radius, which (thanks to RING_GAP_WEIGHTS's growing outer gaps)
  // reaches well past ringBaseRadius — as their 100% reference, not the
  // smaller pre-ring-weighting base above. Without this, a LOW-band item at
  // driftDistance 1 topped out at ringBaseRadius, leaving a large, visibly
  // empty gap between the outermost dot ever possible and the outermost ring
  // actually drawn. The margin keeps a dot/label right at driftDistance 1
  // from clipping past the canvas edge.
  const usableRadius = outerRingRadius - EDGE_MARGIN;

  const withDrift = items
    .map((item) => ({ item, ...computeDrift(item, now) }))
    .filter(({ attentionState }) => attentionState !== 'DORMANT')
    .sort((a, b) => b.attentionScore - a.attentionScore)
    .slice(0, MAX_VISIBLE_ITEMS);

  const bandGroups: Record<BandName, typeof withDrift> = { HIGH: [], MEDIUM: [], LOW: [] };
  for (const entry of withDrift) {
    bandGroups[entry.attentionState as BandName].push(entry);
  }

  const rankedDistanceById = new Map<string, number>();
  (Object.keys(bandGroups) as BandName[]).forEach((state) => {
    const group = bandGroups[state]; // already sorted by score, descending, from withDrift above
    group.forEach((entry, rank) => {
      rankedDistanceById.set(entry.item.id, rankBasedDistance(rank, group.length, BAND_RANGE[state]));
    });
  });

  const bandByItemId = new Map(withDrift.map((entry) => [entry.item.id, entry.attentionState as BandName]));

  // Each band gets its own full 360° distribution AND its own starting
  // offset (BAND_ANGLE_OFFSET_DEG) — distributing independently isn't
  // enough on its own: two bands both starting their grid at 0° can still
  // land items from different bands on the same radial line (same angle,
  // different radius), stacking their labels outward from center even
  // though neither band's own items collide with each other.
  const angleById = new Map<string, number>();
  (Object.keys(bandGroups) as BandName[]).forEach((state) => {
    for (const [id, angle] of assignEvenAngles(bandGroups[state], BAND_ANGLE_OFFSET_DEG[state])) {
      angleById.set(id, angle);
    }
  });

  // withDrift is already sorted by attentionScore descending — placements
  // inherit that same fixed order, which resolveHardCollisions relies on:
  // the lower array index in any colliding pair is always the higher-
  // priority item, and it's never the one displaced by the other's own
  // resolution.
  const placements: Placement[] = withDrift.map(({ item, attentionScore }) => {
    const driftDistance = rankedDistanceById.get(item.id) ?? 0;
    const bandName = bandByItemId.get(item.id) ?? 'LOW';
    const band = BAND_RANGE[bandName];
    const angle = angleById.get(item.id) ?? 0;
    let bandMinRadius = band.min * usableRadius;
    let bandMaxRadius = band.max * usableRadius;
    if (bandName === 'LOW') {
      const labelHeight = labelHeights.get(item.id) ?? estimatedLabelHeight(item.text);
      const safeMax = maxSafeLowBandRadius(angle, labelHeight, center);
      bandMaxRadius = Math.min(bandMaxRadius, safeMax);
      // Guards against an inverted [min, max] range for an item whose angle
      // happens to sit close enough to an axis that even the band's own
      // minimum radius isn't safe — findClearingPlacement's radius search
      // (see resolveHardCollisions) assumes bandMinRadius <= bandMaxRadius.
      bandMinRadius = Math.min(bandMinRadius, bandMaxRadius);
    }
    return {
      item,
      radius: Math.min(driftDistance * usableRadius, bandMaxRadius),
      angle,
      attentionScore,
      bandMinRadius,
      bandMaxRadius,
    };
  });

  const heightOf = makeHeightLookup(placements, labelHeights);
  const { converged, iterations } = resolveHardCollisions(placements, center, heightOf, size);
  // Only warn once every item has a *real* measured height — the first
  // frame or two after mount necessarily runs on estimates alone, and a
  // transient, estimate-driven near-miss there isn't the "silent overlap in
  // the actual shipped layout" this warning exists to catch.
  const allMeasured = placements.every((p) => labelHeights.has(p.item.id));
  if (__DEV__ && allMeasured && !converged) {
    // eslint-disable-next-line no-console
    console.warn(
      `[Radar] ${placements.length} items: could not fully clear all label/dot collisions within ${MAX_RESOLUTION_ITERATIONS} iterations.`,
    );
  }
  if (__DEV__ && allMeasured) {
    devIterationSum += iterations;
    devIterationCalls += 1;
    if (devIterationCalls % DEV_LOG_EVERY_N_CALLS === 0) {
      // eslint-disable-next-line no-console
      console.log(
        `[Radar] collision resolver: avg ${(devIterationSum / devIterationCalls).toFixed(1)} iterations over last ${devIterationCalls} layout passes (last pass: ${iterations}).`,
      );
    }
  }

  return placements.map(({ item, radius, angle, attentionScore }) => {
    const { x, y } = polarToScreen(center, center, radius, angle);
    return { item, x, y, driftDistance: radius / usableRadius, attentionScore };
  });
}

// Where the default camera should frame — a driftDistance-weighted centroid
// (closer to center = more urgent = more weight) rather than the radar's
// true geometric center, so the default view lands on wherever the actual
// cluster of relevant items is instead of an arbitrary fixed point that may
// be mostly empty space. Falls back to the true center with no items.
export function getClusterFocus(positioned: RadarLayoutItem[], center: number): Point {
  if (positioned.length === 0) return { x: center, y: center };

  let weightSum = 0;
  let weightedX = 0;
  let weightedY = 0;
  for (const { x, y, driftDistance } of positioned) {
    const weight = 1 - driftDistance;
    weightSum += weight;
    weightedX += x * weight;
    weightedY += y * weight;
  }
  if (weightSum <= 0) return { x: center, y: center };
  return { x: weightedX / weightSum, y: weightedY / weightSum };
}
