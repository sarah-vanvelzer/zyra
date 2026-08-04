import ItemDetailSheet from '@/components/ItemDetailSheet';
import { useItems } from '@/components/ItemsProvider';

// Mounted in the tabs layout, above <Tabs> (so it covers the tab bar too,
// matching the old full-screen route's coverage) — but sourced from the same
// ItemsProvider that Home reads/writes, so this is a live overlay over
// Home's actual mounted content, not a separate screen with its own copy.
export default function ItemDetailOverlay() {
  const { openItem, setOpenItem, updateItem, removeItem } = useItems();

  if (!openItem) return null;

  return (
    <ItemDetailSheet
      key={openItem.id}
      item={openItem}
      onClose={() => setOpenItem(null)}
      onItemChange={updateItem}
      onItemRemoved={removeItem}
    />
  );
}
