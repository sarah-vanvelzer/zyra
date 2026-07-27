// Shared items state + "which item's detail sheet is open" state, lifted
// above the Home tab so the Item Detail overlay (rendered in the tabs
// layout, above the tab bar) and Home (which owns the Radar) can both see
// the same live data — the overlay needs Home's actual items array so
// dragging its sheet down reveals the real, current Radar/DriftingUp
// content, not a separate re-fetched copy.

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

import { getItems } from '@/lib/storage';
import type { Item } from '@/lib/types';

// A fresh object every time updateItem runs (never just the item id alone)
// so Radar's follow-camera effect — keyed on this value's identity — fires
// on every single Boost/Lower, including a second tap on the same item
// whose id wouldn't otherwise look "new".
export interface FollowSignal {
  id: string;
  seq: number;
}

interface ItemsContextValue {
  items: Item[];
  refreshItems: () => Promise<void>;
  openItem: Item | null;
  setOpenItem: (item: Item | null) => void;
  // Persists elsewhere (Boost/Lower) call this to sync the change into both
  // the items list (so Radar/DriftingUp reposition) and openItem (so the
  // sheet itself reflects it), in one place.
  updateItem: (updated: Item) => void;
  removeItem: (id: string) => void;
  // Set every time updateItem runs — Radar watches this to pan the camera
  // onto whichever item was just Boosted/Lowered, so a reposition that lands
  // outside the current pan/zoom framing doesn't read as the item vanishing.
  followSignal: FollowSignal | null;
}

const ItemsContext = createContext<ItemsContextValue | null>(null);

export function ItemsProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const [openItem, setOpenItem] = useState<Item | null>(null);
  const [followSignal, setFollowSignal] = useState<FollowSignal | null>(null);
  const followSeqRef = useRef(0);

  const refreshItems = useCallback(async () => {
    const stored = await getItems();
    setItems(stored.filter((item) => !item.completed));
  }, []);

  const updateItem = useCallback((updated: Item) => {
    setItems((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setOpenItem((prev) => (prev && prev.id === updated.id ? updated : prev));
    followSeqRef.current += 1;
    setFollowSignal({ id: updated.id, seq: followSeqRef.current });
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <ItemsContext.Provider
      value={{ items, refreshItems, openItem, setOpenItem, updateItem, removeItem, followSignal }}
    >
      {children}
    </ItemsContext.Provider>
  );
}

export function useItems(): ItemsContextValue {
  const context = useContext(ItemsContext);
  if (!context) throw new Error('useItems must be used within ItemsProvider');
  return context;
}
