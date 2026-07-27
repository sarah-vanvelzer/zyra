// Data model per CLAUDE.md — the single source of truth for what an Item is.

export type InitialWeight = 'LOW' | 'MEDIUM' | 'HIGH';
export type AttentionState = 'HIGH' | 'MEDIUM' | 'LOW' | 'DORMANT';
export type DriftDirection = 'up' | 'down' | 'stable';

export interface DriftEvent {
  timestamp: string; // ISO date
  direction: DriftDirection;
  reason: string; // human-readable, shown in Activity log + reason tags
}

export interface Item {
  id: string;
  text: string;
  initialWeight: InitialWeight; // set once at creation
  userWeight: number; // persistent baseline gravity, adjusted by Boost/Lower
  dismissCount: number; // "not now" / ignore count, drives decay penalty
  lastInteractionAt: string; // ISO date, drives dormancy correction
  createdAt: string; // ISO date
  deadline?: string; // ISO date, optional
  attentionState: AttentionState; // computed, for UI mapping
  driftHistory: DriftEvent[];
  completed: boolean;
}
