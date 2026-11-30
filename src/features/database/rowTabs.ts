import { useEffect, type RefObject } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { holdFocus } from '@/app/focus';
import { t } from '@/i18n';
import { toast } from '@/store/toasts';
import { useTabs } from '@/store/tabs';
import { useWorkspace } from '@/store/workspace';
import type { DatabaseContent } from './model';
import { rowIcon } from './rowLook';
import { titleProperty } from './values';

const NONE: string[] = [];

/**
 * Onglets des lignes de la base ouverte (ADR 0021 §4), tenus d'accord avec elle. La base est la
 * seule à connaître ses lignes ; dès qu'elle est lue ou modifiée :
 * - l'onglet d'une ligne prend son titre et son icône du jour (il les garde pour s'afficher, et
 *   se restaurer au lancement, sans lire la base) ;
 * - celui d'une ligne disparue se ferme, sans erreur : supprimée ici, sur un autre appareil
 *   (synchronisation), ou par une version restaurée ;
 * - si c'était la ligne affichée, sa base prend sa place et le focus va à elle.
 *
 * Sans onglet de ligne sur cette base, rien n'est parcouru (20 000 lignes dans la base de
 * référence) ; avec, une recherche par onglet.
 *
 * `latest` : la base telle qu'elle vient d'être modifiée (la ref de `DatabaseView`), en avance sur
 * `db` quand une ligne est créée puis ouverte hors d'un geste (après une attente) : React peut
 * alors afficher la nouvelle adresse avant la nouvelle base, et la ligne semblerait absente.
 */
export function useRowTabs(
  pageId: string,
  db: DatabaseContent,
  latest: RefObject<DatabaseContent>,
) {
  // Astuce React : `useShallow` compare le tableau élément par élément ; l'effet ne repart que si
  // les lignes en onglet changent, pas à chaque mouvement d'un autre onglet.
  const inTabs = useTabs(
    useShallow((s) => {
      const ids = s.tabs.filter((tab) => tab.pageId === pageId && tab.rowId).map((t) => t.rowId!);
      return ids.length ? ids : NONE;
    }),
  );
  const shown = useWorkspace((s) => (s.currentId === pageId ? s.currentRowId : null));
  useEffect(() => {
    if (!inTabs.length && !shown) return;
    const { rows } = latest.current;
    const title = titleProperty(latest.current).id;
    const gone = !!shown && !rows.some((row) => row.id === shown);
    useTabs.getState().syncRows(pageId, (rowId) => {
      const row = rows.find((r) => r.id === rowId);
      if (!row) return null;
      const value = row.cells[title];
      return { title: typeof value === 'string' ? value : '', icon: rowIcon(row) ?? undefined };
    });
    // La ligne affichée a disparu sous les yeux : le dire, et ne pas laisser le focus sur <body>.
    if (gone && useWorkspace.getState().currentRowId !== shown) {
      toast(t('database.row.gone'), 'info');
      holdFocus(null);
    }
    // `db` : l'effet repart à chaque changement de la base, qu'il lit par `latest`.
  }, [pageId, db, latest, inTabs, shown]);
}
