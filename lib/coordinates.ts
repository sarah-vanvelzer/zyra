// Polar -> screen coordinate mapping for the Radar. Distance from center
// comes from the drift engine's driftDistance; angle is derived from an even
// per-band slice assignment (see assignEvenAngles in lib/radarLayout.ts),
// jittered by a stable per-id offset so it doesn't look robotically uniform
// — this file just provides that stable per-id randomness and the actual
// polar->cartesian conversion, both id-hash-based so results stay identical
// across renders and sessions.

export interface Point {
  x: number;
  y: number;
}

export function polarToScreen(centerX: number, centerY: number, radius: number, angleRadians: number): Point {
  return {
    x: centerX + radius * Math.cos(angleRadians),
    y: centerY + radius * Math.sin(angleRadians),
  };
}

function hashId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash;
}

// Deterministic per-id angle in radians [0, 2π) — `hash % 360` draws from the
// full circle, not a partial arc. Kept as a fallback/reference; the radar
// itself no longer uses this directly for placement (see assignEvenAngles)
// since independent per-item hashes, drawn from only ~15 items, cluster
// unevenly around the circle far more often than they spread out.
export function stableAngleForId(id: string): number {
  return (hashId(id) % 360) * (Math.PI / 180);
}

// A stable, deterministic pseudo-random value in [0, 1) per id — used to
// jitter an item within its assigned slice (see assignEvenAngles) so the
// result reads as natural placement rather than a robotic, perfectly even
// grid, while still being identical across renders and sessions.
export function stableUnitForId(id: string): number {
  return (hashId(id) % 10000) / 10000;
}
