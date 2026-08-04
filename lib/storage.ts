// Local persistence for items — MVP has no backend, so AsyncStorage is the
// only source of truth. Kept intentionally dumb (read/write the whole list);
// the drift engine in drift.ts owns all the logic for how an Item changes.

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Item } from './types';

const ITEMS_KEY = 'zyra:items';

export async function getItems(): Promise<Item[]> {
  const raw = await AsyncStorage.getItem(ITEMS_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as Item[];
  } catch {
    return [];
  }
}

export async function saveItems(items: Item[]): Promise<void> {
  await AsyncStorage.setItem(ITEMS_KEY, JSON.stringify(items));
}

export async function upsertItem(item: Item): Promise<Item[]> {
  const items = await getItems();
  const index = items.findIndex((existing) => existing.id === item.id);
  const next = index === -1 ? [...items, item] : items.map((existing, i) => (i === index ? item : existing));
  await saveItems(next);
  return next;
}

// A hard delete. Not used by "Completed" — completing an item soft-completes
// it via upsertItem (completed: true) so it stays queryable, per CLAUDE.md's
// "nothing is ever silently lost" principle. Kept as a generic primitive for
// cases that genuinely need to remove a record.
export async function deleteItem(id: string): Promise<Item[]> {
  const items = await getItems();
  const next = items.filter((item) => item.id !== id);
  await saveItems(next);
  return next;
}
