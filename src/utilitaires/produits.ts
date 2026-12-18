import type { Produit } from '../types/comptabilite';

function extraireTimestampChrono(produit: Pick<Produit, 'createdAt'>): number {
  const brut = (produit.createdAt || '').trim();
  if (!brut) return Number.NaN;
  const ms = Date.parse(brut);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * Trie les produits par ordre chronologique décroissant (plus récents en premier).
 * - Les produits horodatés (`createdAt`) précèdent les anciens produits sans date.
 * - À date égale ou absente, l'ordre d'origine du tableau est préservé (stable).
 */
export function trierProduitsChronoDecroissant<T extends Pick<Produit, 'createdAt'>>(
  produits: readonly T[]
): T[] {
  return produits
    .map((item, index) => ({
      item,
      index,
      ts: extraireTimestampChrono(item),
    }))
    .sort((a, b) => {
      const aValide = Number.isFinite(a.ts);
      const bValide = Number.isFinite(b.ts);
      if (aValide && bValide) {
        if (b.ts !== a.ts) return b.ts - a.ts;
        return a.index - b.index;
      }
      if (aValide) return -1;
      if (bValide) return 1;
      return a.index - b.index;
    })
    .map((entree) => entree.item);
}
