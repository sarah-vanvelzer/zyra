// Placeholder items for previewing the Radar's positioning before real
// storage-backed data is wired up in Phase 3. Five scenarios, one per force
// in the drift algorithm, so each AttentionState is represented and the
// urgency ordering (HIGH closest to center, DORMANT furthest out) is
// visually verifiable:
//   1. HIGH — deadline pressure (due in 3 days)
//   2. MEDIUM — baseline weight only, created weeks ago, no deadline
//   3. LOW — freshly created today, no forces have acted on it yet
//   4. LOW-via-decay — repeatedly dismissed, showing the feedback penalty
//   5. DORMANT — old baseline plus dismissals plus long neglect

import { createDriftEvent, reasonForDeadline, reasonForIgnored, reasonForResurfacing, reasonForStable } from './reasons';
import type { Item } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * DAY_MS).toISOString();
}

function mockItem(overrides: Partial<Item> & Pick<Item, 'id' | 'text' | 'initialWeight' | 'userWeight'>): Item {
  return {
    dismissCount: 0,
    lastInteractionAt: daysAgo(0),
    createdAt: daysAgo(0),
    attentionState: 'MEDIUM',
    driftHistory: [],
    completed: false,
    ...overrides,
  };
}

export const mockItems: Item[] = [
  mockItem({
    id: 'mock-visa',
    text: 'Submit visa application',
    initialWeight: 'HIGH',
    userWeight: 80,
    deadline: daysFromNow(3),
    createdAt: daysAgo(10),
    lastInteractionAt: daysAgo(1),
    attentionState: 'HIGH',
    driftHistory: [createDriftEvent('up', reasonForDeadline(3), daysAgo(1))],
  }),
  mockItem({
    id: 'mock-sourdough',
    text: 'Learn to bake sourdough',
    initialWeight: 'MEDIUM',
    userWeight: 50,
    createdAt: daysAgo(42),
    lastInteractionAt: daysAgo(20),
    attentionState: 'MEDIUM',
    driftHistory: [createDriftEvent('stable', reasonForStable(), daysAgo(20))],
  }),
  mockItem({
    id: 'mock-bookshelf',
    text: 'Reorganize bookshelf',
    initialWeight: 'LOW',
    userWeight: 20,
    createdAt: daysAgo(0),
    lastInteractionAt: daysAgo(0),
    attentionState: 'LOW',
    driftHistory: [],
  }),
  mockItem({
    id: 'mock-resume',
    text: 'Update resume',
    initialWeight: 'MEDIUM',
    userWeight: 50,
    dismissCount: 5,
    createdAt: daysAgo(15),
    lastInteractionAt: daysAgo(2),
    attentionState: 'LOW',
    driftHistory: [
      createDriftEvent('down', reasonForIgnored(1), daysAgo(14)),
      createDriftEvent('down', reasonForIgnored(2), daysAgo(10)),
      createDriftEvent('down', reasonForIgnored(3), daysAgo(7)),
      createDriftEvent('down', reasonForIgnored(4), daysAgo(4)),
      createDriftEvent('down', reasonForIgnored(5), daysAgo(2)),
    ],
  }),
  mockItem({
    id: 'mock-guitar',
    text: 'Learn guitar',
    initialWeight: 'LOW',
    userWeight: 20,
    dismissCount: 4,
    createdAt: daysAgo(200),
    lastInteractionAt: daysAgo(180),
    attentionState: 'DORMANT',
    driftHistory: [
      createDriftEvent('down', reasonForIgnored(4), daysAgo(190)),
      createDriftEvent('up', reasonForResurfacing(150), daysAgo(30)),
    ],
  }),
];
