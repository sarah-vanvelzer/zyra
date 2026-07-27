// The drift engine — Zyra's core IP. Combines three forces into a single
// attentionScore, then maps that score to the AttentionState the UI renders
// and to a normalized driftDistance the Radar uses for placement.
//
// Force 1 (time pressure): deadline proximity + slow aging so nothing gets
//   permanently buried.
// Force 2 (attention feedback): userWeight is a persistent baseline the user
//   adjusts via Boost/Lower; repeated dismissals apply a decay penalty.
// Force 3 (dormancy correction): long-ignored items get a small periodic
//   resurfacing bias.
//
// attentionScore is always recomputed on demand from the item's persisted
// fields — it is never itself persisted. DriftEvents are only appended by the
// explicit action functions below (boost/lower/dismiss/refresh), not by
// computeDrift, so read-only calls (e.g. positioning dots on the Radar) never
// have side effects.

import { daysBetween } from './dates';
import {
  createDriftEvent,
  reasonForAging,
  reasonForDeadline,
  reasonForIgnored,
  reasonForResurfacing,
  reasonForStable,
  reasonForUserBoosted,
  reasonForUserLowered,
} from './reasons';
import type { AttentionState, DriftDirection, InitialWeight, Item } from './types';

const INITIAL_WEIGHT_BASELINE: Record<InitialWeight, number> = {
  LOW: 20,
  MEDIUM: 50,
  HIGH: 80,
};

const BOOST_STEP = 15;
const LOWER_STEP = 15;
const MIN_USER_WEIGHT = 0;
const MAX_USER_WEIGHT = 100;

const DISMISS_PENALTY_PER_COUNT = 6;
const MAX_DISMISS_PENALTY = 30;

const DEADLINE_WINDOW_DAYS = 30;
const DEADLINE_MAX_BONUS = 40;

// Aging and dormancy bonuses are deliberately small and capped low: their job
// is to keep a neglected item from being permanently invisible, not to pull it
// out of DORMANT on their own. A LOW-baseline item (20) with no negative force
// acting on it should settle at LOW, never DORMANT — DORMANT is reserved for
// items the user has actively pushed away (dismissals/Lower) and then left
// untouched for a long time.
const AGING_RATE_PER_DAY = 0.15;
const AGING_CAP = 8;

const DORMANCY_THRESHOLD_DAYS = 21;
const DORMANCY_RESURFACE_INTERVAL_DAYS = 30;
const DORMANCY_RESURFACE_STEP = 5;
const DORMANCY_MAX_BONUS = 10;

const STATE_THRESHOLDS = { HIGH: 70, MEDIUM: 40, LOW: 15 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Force 1a: pulls sharply inward as a deadline nears; maxes out once overdue.
function deadlinePressure(item: Item, now: Date): number {
  if (!item.deadline) return 0;
  const daysUntil = daysBetween(now, new Date(item.deadline));
  if (daysUntil <= 0) return DEADLINE_MAX_BONUS;
  if (daysUntil >= DEADLINE_WINDOW_DAYS) return 0;
  return DEADLINE_MAX_BONUS * (1 - daysUntil / DEADLINE_WINDOW_DAYS);
}

// Force 1b: untouched items slowly gain urgency so they don't get buried.
function agingPressure(item: Item, now: Date): number {
  const daysSinceInteraction = Math.max(0, daysBetween(new Date(item.lastInteractionAt), now));
  return Math.min(AGING_CAP, daysSinceInteraction * AGING_RATE_PER_DAY);
}

// Force 2b: repeated "not now" dismissals decay the score.
function dismissPenalty(item: Item): number {
  return Math.min(MAX_DISMISS_PENALTY, item.dismissCount * DISMISS_PENALTY_PER_COUNT);
}

// Force 3: a small periodic resurfacing bias for long-ignored items.
function dormancyBonus(item: Item, now: Date): number {
  const daysSinceInteraction = daysBetween(new Date(item.lastInteractionAt), now);
  if (daysSinceInteraction < DORMANCY_THRESHOLD_DAYS) return 0;
  const cyclesElapsed = Math.floor((daysSinceInteraction - DORMANCY_THRESHOLD_DAYS) / DORMANCY_RESURFACE_INTERVAL_DAYS) + 1;
  return Math.min(DORMANCY_MAX_BONUS, cyclesElapsed * DORMANCY_RESURFACE_STEP);
}

export function computeAttentionScore(item: Item, now: Date = new Date()): number {
  const raw =
    item.userWeight -
    dismissPenalty(item) +
    deadlinePressure(item, now) +
    agingPressure(item, now) +
    dormancyBonus(item, now);
  return clamp(raw, 0, 100);
}

export function mapScoreToAttentionState(score: number): AttentionState {
  if (score >= STATE_THRESHOLDS.HIGH) return 'HIGH';
  if (score >= STATE_THRESHOLDS.MEDIUM) return 'MEDIUM';
  if (score >= STATE_THRESHOLDS.LOW) return 'LOW';
  return 'DORMANT';
}

// A maxed-out score (e.g. an overdue deadline) would otherwise map to
// driftDistance 0 — exactly on top of the center point. A point sitting
// exactly at the center has no room around it for label collision avoidance
// to work with (a zero-radius circle has zero circumference), so floor the
// distance just off center instead.
const MIN_DRIFT_DISTANCE = 0.12;

// Each visible attention state gets its own third of the radar's radius —
// HIGH innermost, LOW outermost — so items spread across the canvas's full
// available space instead of all clustering near the center regardless of
// state. Bands meet exactly at the thresholds (1/3, 2/3) so distance is
// still continuous across a HIGH/MEDIUM/MEDIUM/LOW boundary, just no longer
// continuous into DORMANT below — that state is unchanged (see the `else`
// branch below), deliberately outside this three-band spread.
// Exported so lib/radarLayout.ts can place items within a band by rank
// (relative to their current band-mates) instead of mapping each item's own
// score straight to a fixed radius — the ranges themselves are unchanged,
// just shared with the one other place that needs them.
export const HIGH_BAND = { min: 0, max: 1 / 3 };
export const MEDIUM_BAND = { min: 1 / 3, max: 2 / 3 };
export const LOW_BAND = { min: 2 / 3, max: 1 };

// Where a score falls within its own band, linearly — e.g. a 71 (barely
// HIGH) sits near the outer edge of the HIGH band, a 99 sits near its inner
// edge, but neither ever leaves the HIGH third. scoreMax always maps to
// band.min (closer to center = more attention) and scoreMin to band.max.
function bandedDistance(score: number, scoreMin: number, scoreMax: number, band: { min: number; max: number }): number {
  const t = clamp((scoreMax - score) / (scoreMax - scoreMin), 0, 1);
  return band.min + t * (band.max - band.min);
}

export function mapScoreToDriftDistance(score: number): number {
  const clamped = clamp(score, 0, 100);

  if (clamped >= STATE_THRESHOLDS.HIGH) {
    return Math.max(MIN_DRIFT_DISTANCE, bandedDistance(clamped, STATE_THRESHOLDS.HIGH, 100, HIGH_BAND));
  }
  if (clamped >= STATE_THRESHOLDS.MEDIUM) {
    return bandedDistance(clamped, STATE_THRESHOLDS.MEDIUM, STATE_THRESHOLDS.HIGH, MEDIUM_BAND);
  }
  if (clamped >= STATE_THRESHOLDS.LOW) {
    return bandedDistance(clamped, STATE_THRESHOLDS.LOW, STATE_THRESHOLDS.MEDIUM, LOW_BAND);
  }
  // DORMANT — unchanged: a plain inverse mapping, not part of the three-band
  // spread above (dormant items stay off-radar/hidden as before).
  return Math.max(MIN_DRIFT_DISTANCE, 1 - clamped / 100);
}

export interface DriftResult {
  attentionScore: number;
  attentionState: AttentionState;
  driftDistance: number;
}

export function computeDrift(item: Item, now: Date = new Date()): DriftResult {
  const attentionScore = computeAttentionScore(item, now);
  return {
    attentionScore,
    attentionState: mapScoreToAttentionState(attentionScore),
    driftDistance: mapScoreToDriftDistance(attentionScore),
  };
}

export function createItem(
  text: string,
  initialWeight: InitialWeight,
  deadline?: string,
  now: Date = new Date(),
): Item {
  const timestamp = now.toISOString();
  const userWeight = INITIAL_WEIGHT_BASELINE[initialWeight];
  const item: Item = {
    id: generateId(),
    text,
    initialWeight,
    userWeight,
    dismissCount: 0,
    lastInteractionAt: timestamp,
    createdAt: timestamp,
    deadline,
    // placeholder — computed below from the fully-assembled item so a close
    // deadline already counts toward the very first attentionState
    attentionState: 'DORMANT',
    driftHistory: [],
    completed: false,
  };
  return { ...item, attentionState: mapScoreToAttentionState(computeAttentionScore(item, now)) };
}

// Boost/Lower are not one-time nudges — they permanently raise or lower the
// item's userWeight baseline, so the system learns the user's real priorities.
export function boostItem(item: Item, now: Date = new Date()): Item {
  const timestamp = now.toISOString();
  const userWeight = clamp(item.userWeight + BOOST_STEP, MIN_USER_WEIGHT, MAX_USER_WEIGHT);
  const updated: Item = { ...item, userWeight, lastInteractionAt: timestamp };
  const attentionState = mapScoreToAttentionState(computeAttentionScore(updated, now));
  return {
    ...updated,
    attentionState,
    driftHistory: [...item.driftHistory, createDriftEvent('up', reasonForUserBoosted(), timestamp)],
  };
}

export function lowerItem(item: Item, now: Date = new Date()): Item {
  const timestamp = now.toISOString();
  let userWeight = clamp(item.userWeight - LOWER_STEP, MIN_USER_WEIGHT, MAX_USER_WEIGHT);
  let updated: Item = { ...item, userWeight, lastInteractionAt: timestamp };
  let score = computeAttentionScore(updated, now);
  // A single explicit Lower is a "show this less" nudge, not a request to
  // archive the item — DORMANT is reserved for something the user has
  // pushed away repeatedly (see dismissItem's decay penalty) or left
  // neglected a long time, per this file's own design comment above. Without
  // this guard, an item already sitting at a modest LOW-band userWeight can
  // cross the DORMANT threshold from a single tap: lastInteractionAt resets
  // to now, zeroing out agingPressure/dormancyBonus, so score collapses to
  // roughly just userWeight - LOWER_STEP — easily under STATE_THRESHOLDS.LOW
  // for anything that started under ~30. That reads as the item silently
  // vanishing, not "drifted quieter." Only guards items that weren't already
  // dormant before this tap — Lower can still settle an already-dormant item
  // deeper, and repeated dismissals can still push a LOW item to dormant the
  // slow, explainable way.
  const wasDormant = mapScoreToAttentionState(computeAttentionScore(item, now)) === 'DORMANT';
  if (!wasDormant && score < STATE_THRESHOLDS.LOW) {
    userWeight = clamp(userWeight + (STATE_THRESHOLDS.LOW - score), MIN_USER_WEIGHT, MAX_USER_WEIGHT);
    updated = { ...updated, userWeight };
    score = computeAttentionScore(updated, now);
  }
  const attentionState = mapScoreToAttentionState(score);
  return {
    ...updated,
    attentionState,
    driftHistory: [...item.driftHistory, createDriftEvent('down', reasonForUserLowered(), timestamp)],
  };
}

// A "not now" dismissal — applies the decay penalty via dismissCount.
export function dismissItem(item: Item, now: Date = new Date()): Item {
  const timestamp = now.toISOString();
  const dismissCount = item.dismissCount + 1;
  const updated: Item = { ...item, dismissCount, lastInteractionAt: timestamp };
  const attentionState = mapScoreToAttentionState(computeAttentionScore(updated, now));
  return {
    ...updated,
    attentionState,
    driftHistory: [...item.driftHistory, createDriftEvent('down', reasonForIgnored(dismissCount), timestamp)],
  };
}

// A soft-complete — the item stays in storage (nothing is ever silently
// lost) but drops off the radar. Not a drift event: finishing something
// isn't an attention move, so it doesn't get an up/down/stable entry.
export function completeItem(item: Item, now: Date = new Date()): Item {
  return { ...item, completed: true, lastInteractionAt: now.toISOString() };
}

function stateRank(state: AttentionState): number {
  return { DORMANT: 0, LOW: 1, MEDIUM: 2, HIGH: 3 }[state];
}

// The single most salient explanation for why an item currently sits where
// it does — used for both the "Drifting Up" reason tags (live, current state)
// and refreshItemDrift's logged reason (a rising transition). Priority favors
// the most specific/actionable force first, falling back to "stable" when an
// item is simply high because of its own baseline weight with no active force.
export function explainAttention(item: Item, now: Date = new Date()): string {
  const daysUntilDeadline = item.deadline ? daysBetween(now, new Date(item.deadline)) : null;
  const daysSinceInteraction = Math.max(0, daysBetween(new Date(item.lastInteractionAt), now));
  const baseline = INITIAL_WEIGHT_BASELINE[item.initialWeight];

  if (daysUntilDeadline !== null && daysUntilDeadline <= DEADLINE_WINDOW_DAYS) {
    return reasonForDeadline(daysUntilDeadline);
  }
  if (daysSinceInteraction >= DORMANCY_THRESHOLD_DAYS) {
    return reasonForResurfacing(daysSinceInteraction);
  }
  if (item.userWeight > baseline) {
    return reasonForUserBoosted();
  }
  if (daysSinceInteraction > 0) {
    return reasonForAging(daysSinceInteraction);
  }
  return reasonForStable();
}

// The live direction behind explainAttention's reason string — every branch
// above returns an "up" reason except the stable fallback, so this is just
// reading the arrow back off, but as a proper type instead of string
// sniffing at every call site (e.g. "Drifting Up" filtering out anything
// that isn't actually trending up).
export function explainAttentionDirection(item: Item, now: Date = new Date()): DriftDirection {
  const reason = explainAttention(item, now);
  if (reason.startsWith('↑')) return 'up';
  if (reason.startsWith('↓')) return 'down';
  return 'stable';
}

// Meant to be called periodically (e.g. on app open), not on every render.
// Recomputes attentionState and, only if it actually changed, appends a
// DriftEvent explaining why — so the Activity log never fills up with
// no-op entries.
export function refreshItemDrift(item: Item, now: Date = new Date()): Item {
  const { attentionState } = computeDrift(item, now);
  if (attentionState === item.attentionState) return item;

  const direction: DriftDirection = stateRank(attentionState) > stateRank(item.attentionState) ? 'up' : 'down';
  const reason = direction === 'up' ? explainAttention(item, now) : reasonForIgnored(item.dismissCount);

  return {
    ...item,
    attentionState,
    driftHistory: [...item.driftHistory, createDriftEvent(direction, reason, now.toISOString())],
  };
}
