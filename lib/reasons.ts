// Human-readable reason strings for DriftEvents — the "receipts" behind every
// attention move. Shared by the "Drifting Up" reason tags and the Detail
// modal's Activity log, so every caller gets identical wording.

import { daysBetween } from './dates';
import type { DriftDirection, DriftEvent } from './types';

function plural(count: number): string {
  return Math.abs(count) === 1 ? '' : 's';
}

// daysUntil must already be a calendar-day difference (see daysBetween in
// lib/dates.ts) — every caller of this function goes through that shared
// helper, so "today"/"tomorrow"/"in N days" reflect actual calendar days in
// the user's local timezone, not raw millisecond/hour math.
export function reasonForDeadline(daysUntil: number): string {
  if (daysUntil < 0) {
    const overdueDays = Math.abs(daysUntil);
    return `↑ overdue by ${overdueDays} day${plural(overdueDays)}`;
  }
  if (daysUntil === 0) return '↑ deadline today';
  if (daysUntil === 1) return '↑ deadline tomorrow';
  return `↑ deadline in ${daysUntil} days`;
}

export function reasonForAging(daysSinceInteraction: number): string {
  return `↑ untouched for ${daysSinceInteraction} day${plural(daysSinceInteraction)}`;
}

export function reasonForIgnored(dismissCount: number): string {
  return `↓ ignored ${dismissCount} time${plural(dismissCount)}`;
}

export function reasonForResurfacing(daysSinceInteraction: number): string {
  return `↑ resurfacing after ${daysSinceInteraction} days`;
}

export function reasonForStable(): string {
  return '→ stable (no change)';
}

export function reasonForUserBoosted(): string {
  return '↑ user boosted';
}

export function reasonForUserLowered(): string {
  return '↓ user lowered';
}

export function createDriftEvent(
  direction: DriftDirection,
  reason: string,
  timestamp: string = new Date().toISOString(),
): DriftEvent {
  return { timestamp, direction, reason };
}

function formatRelativeTime(timestamp: string, now: Date): string {
  const days = daysBetween(new Date(timestamp), now);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

// Bold line in the Activity timeline, e.g. "Moved up · 2 days ago".
export function actionLineForEvent(event: DriftEvent, now: Date = new Date()): string {
  const verb = event.direction === 'up' ? 'Moved up' : event.direction === 'down' ? 'Moved down' : 'Stayed stable';
  return `${verb} · ${formatRelativeTime(event.timestamp, now)}`;
}

// Muted line under the action line, e.g. "Deadline in 12 days". The arrow
// prefix is dropped here since the action line above already conveys
// direction — it stays on the raw reason string for other surfaces (reason
// tags) where there's no separate direction indicator.
export function reasonLineForEvent(event: DriftEvent): string {
  const stripped = event.reason.replace(/^[↑↓→]\s*/, '');
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

// "Drifting Up" reason tags keep the arrow (there's no separate direction
// indicator like the Activity timeline has) but capitalize the first word,
// e.g. "↑ deadline in 12 days" -> "↑ Deadline in 12 days".
export function reasonTag(reason: string): string {
  return reason.replace(/^([↑↓→]\s*)([a-z])/, (_match, prefix, letter) => `${prefix}${letter.toUpperCase()}`);
}
