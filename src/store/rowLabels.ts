import { useEffect } from 'react';
import { create } from 'zustand';
import { backend } from '@/lib/backend';
import type { RowLabel, RowRef } from '@/lib/pageLinks';
import { useWorkspace } from './workspace';

/**
 * Titre et icône des lignes de base citées ailleurs que dans leur base (ADR 0021 §5) : mention,
 * bloc « page », rétrolien. Une ligne n'est pas dans la liste des pages : son libellé se lit dans
 * le cœur (`rowLabels`), sans charger sa base.
 *
 * - **Un appel pour tout ce qui s'affiche ensemble** : les demandes d'un même tour (toutes les
 *   mentions d'un document qui s'ouvre) partent dans une seule requête.
 * - **Relu quand la base change** : chaque libellé garde la date de modification de sa base au
 *   moment de sa lecture ; une ligne renommée, ou supprimée, est relue dès que cette date bouge
 *   (enregistrement, synchronisation). L'ancien libellé reste affiché pendant la relecture.
 */
interface Entry {
  /** `null` : la ligne n'existe plus. */
  label: RowLabel | null;
  /** `updatedAt` de la base quand ce libellé a été lu. */
  stamp: string;
}

interface RowLabelsState {
  labels: Record<string, Entry>;
}

export const useRowLabels = create<RowLabelsState>(() => ({ labels: {} }));

/** Clé d'une ligne : celle des onglets (`tabKey`), un identifiant de page n'a pas de « / ». */
const keyOf = (pageId: string, rowId: string) => `${pageId}/${rowId}`;

// Demandes du tour en cours, et celles déjà parties (par clé : la date demandée).
const queue = new Map<string, RowRef & { stamp: string }>();
const asked = new Map<string, string>();
let scheduled = false;

async function flush() {
  scheduled = false;
  const batch = [...queue.values()];
  queue.clear();
  if (!batch.length) return;
  try {
    const labels = await backend.rowLabels(batch.map(({ pageId, rowId }) => ({ pageId, rowId })));
    useRowLabels.setState((state) => {
      const next = { ...state.labels };
      batch.forEach(({ pageId, rowId, stamp }, index) => {
        next[keyOf(pageId, rowId)] = { label: labels[index] ?? null, stamp };
      });
      return { labels: next };
    });
  } catch {
    // Lecture en échec : rien n'est affirmé (ni titre, ni « supprimée »), la prochaine demande relit.
    for (const { pageId, rowId, stamp } of batch) {
      const key = keyOf(pageId, rowId);
      if (asked.get(key) === stamp) asked.delete(key);
    }
  }
}

/** Demande le libellé d'une ligne, s'il n'est pas déjà connu pour cet état de sa base. */
export function requestRowLabel(pageId: string, rowId: string, stamp: string) {
  const key = keyOf(pageId, rowId);
  if (asked.get(key) === stamp) return;
  asked.set(key, stamp);
  queue.set(key, { pageId, rowId, stamp });
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => void flush());
}

/**
 * Libellé d'une ligne citée : `undefined` tant qu'il n'a jamais été lu, `null` si la ligne (ou sa
 * base) n'existe plus.
 *
 * Astuce React : deux sélecteurs étroits (la date de la base, l'entrée de cette ligne) ; la puce
 * n'est redessinée que si l'un des deux change, pas à chaque page modifiée.
 */
export function useRowLabel(
  pageId: string | null,
  rowId: string | null,
): RowLabel | null | undefined {
  const stamp = useWorkspace((s) =>
    pageId ? s.pages.find((p) => p.id === pageId)?.updatedAt : undefined,
  );
  const entry = useRowLabels((s) => (pageId && rowId ? s.labels[keyOf(pageId, rowId)] : undefined));
  useEffect(() => {
    if (pageId && rowId && stamp !== undefined) requestRowLabel(pageId, rowId, stamp);
  }, [pageId, rowId, stamp]);
  if (!pageId || !rowId) return undefined;
  // Base absente de la liste des pages (supprimée, à la corbeille) : sa ligne n'est plus là.
  if (stamp === undefined) return null;
  return entry ? entry.label : undefined;
}

/** Tests : repart d'un cache vide. */
export function resetRowLabels() {
  queue.clear();
  asked.clear();
  scheduled = false;
  useRowLabels.setState({ labels: {} });
}
