import { availableStock, LEDGER_KEY, loadLedger } from '@/utils/flowerJournal';
import { withShopFlowers } from '@/utils/handbookFlowers';
import { FLOWER_INVENTORY_KEY, KNOWN_FLOWER_KEYS, readInventory } from '@/utils/flowerBoard';
import { useMemo, useState } from 'react';
import { useSaveWorkbenchProgress } from '@/hooks/useSaveWorkbenchProgress';
import {
  flowerKey, getAllBaseFlowerKeys, getFamilyColorTiers, type FlowerColorId, type FlowerFamilyId,
} from '@/utils/flowerHybrid';

const OWNED_STORAGE_KEY = 'maapetit-flower-owned-v1';

function loadOwnedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(OWNED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(
          parsed
            .filter((item): item is string => typeof item === 'string')
            .map((item) => (item === 'daisy:champagne' ? 'daisy:pastel_pink' : item))
            .filter((item) => KNOWN_FLOWER_KEYS.has(item)),
        );
      }
    }
  } catch {
    // 忽略损坏的本地存储
  }
  return new Set(getAllBaseFlowerKeys());
}

export function useFlowerInventory(open: boolean) {
  // 收集进度（本地持久化）
  const [owned, setOwned] = useState<Set<string>>(() => loadOwnedSet());

  const [inventory, setInventory] = useState(readInventory);
  const [ledger, setLedger] = useState(loadLedger);
  const ledgerFailed = useSaveWorkbenchProgress(LEDGER_KEY, ledger, open, undefined, { load: loadLedger, apply: setLedger });
  // 格连商店能买的花要多少有多少：手头数量不计，凡是问「够不够」的地方都当无限
  const available = useMemo(() => withShopFlowers(availableStock(inventory, ledger)), [inventory, ledger]);
  const saveFailed = useSaveWorkbenchProgress(OWNED_STORAGE_KEY, owned, open, undefined, {
    load: loadOwnedSet,
    apply: setOwned,
  });
  const inventorySaveFailed = useSaveWorkbenchProgress(FLOWER_INVENTORY_KEY, inventory, open, undefined, {
    load: readInventory,
    apply: setInventory,
  });

  const toggleOwned = (family: FlowerFamilyId, color: FlowerColorId) => {
    const key = flowerKey(family, color);
    setOwned((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setFamilyOwnedAll = (family: FlowerFamilyId, selectAll: boolean) => {
    const tiers = getFamilyColorTiers(family);
    setOwned((prev) => {
      const next = new Set(prev);
      for (const tier of tiers) {
        const key = flowerKey(family, tier.color);
        if (selectAll || tier.generation === 0) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };


  return {
    owned, setOwned, toggleOwned, setFamilyOwnedAll, inventory, setInventory, ledger, setLedger, available,
    saveFailed, inventorySaveFailed, ledgerFailed,
  };
}
