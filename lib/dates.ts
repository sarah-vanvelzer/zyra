export function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

// Calendar-day difference in the user's local timezone — both dates are
// normalized to local midnight first, so a comparison isn't thrown off by
// partial-day gaps (e.g. "11pm today" vs "1am tomorrow" is 1 calendar day
// apart, not 0 as raw millisecond math would give) or by which timezone the
// underlying ISO string happens to be in. Rounded rather than floored so a
// DST transition (where a calendar "day" isn't always exactly 24h) can't tip
// the result to the wrong side of a whole number. The single source of truth
// for this across the app — deadline proximity (reasonForDeadline), activity
// timestamps (formatRelativeTime), and the drift engine's own aging/deadline
// pressure all go through this, so "today"/"tomorrow"/"N days" stay
// consistent everywhere they're surfaced.
export function daysBetween(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / MS_PER_DAY);
}
