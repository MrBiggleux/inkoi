import { useEffect, useRef, type RefObject } from 'react';
import { focusLost, restFocus } from '@/bestiaire/focus';
import { backend } from '@/lib/backend';
import { useDatabase } from './context';
import type { CellValue, Row } from './model';
import { addRow, duplicateRow } from './ops';

/*
 * Ce que partagent les deux fiches d'une ligne (ADR 0021 §4), le volet (`RowDrawer`) et la pleine
 * page (`RowPage`), hors de leurs composants (`RowSheet.tsx`) : place dans la vue, actions, focus.
 */

/** Cadre d'une ligne ouverte : en volet par-dessus sa base, ou seule en pleine page. */
export type RowFrame = 'drawer' | 'page';

/** Sens d'un passage à la ligne voisine, pour y remettre le focus (`useRowFocus`). */
export type Direction = 'previous' | 'next';

/**
 * Place de la ligne dans la vue active (filtres et tris compris), ses voisines, et les actions
 * qui ne dépendent pas du cadre.
 */
export function useRowActions(row: Row | undefined) {
  const { pageId, view, rows, change, openRow, stageContent } = useDatabase();
  const index = row ? rows.findIndex((r) => r.id === row.id) : -1;

  /** Copie la ligne juste après elle, contenu riche compris. */
  const duplicate = async () => {
    if (!row) return;
    const content = await backend.getRowContent(pageId, row.id);
    let copyId = '';
    change((d) => {
      const next = duplicateRow(d, row.id);
      copyId = next.rows[next.rows.findIndex((r) => r.id === row.id) + 1]?.id ?? '';
      return next;
    });
    if (copyId && content) stageContent(copyId, content);
  };

  /** Ajoute une ligne à la fin de la base et l'ouvre, pour saisir plusieurs lignes d'affilée. */
  const addAtEnd = () => {
    // Dans le kanban, la nouvelle carte rejoint la colonne de la fiche en cours plutôt que « Sans statut ».
    // Kanban groupé : elle rejoint aussi sa section (#301).
    const cells: Record<string, CellValue> = {};
    if (view.type === 'board' && row) {
      for (const key of [view.groupBy, view.subGroupBy]) {
        if (key && row.cells[key] !== undefined) cells[key] = row.cells[key];
      }
    }
    let id = '';
    change((d) => {
      const [updated, created] = addRow(d, cells);
      id = created.id;
      return updated;
    });
    openRow(id);
  };

  return {
    index,
    count: rows.length,
    previous: index > 0 ? rows[index - 1] : undefined,
    next: index >= 0 ? rows[index + 1] : undefined,
    duplicate,
    addAtEnd,
  };
}

/**
 * Le focus suit la ligne affichée (docs/UI.md §4). Passer à la ligne voisine remplace la fiche :
 * le bouton pressé disparaît avec elle, ou reste là mais éteint, en bout de liste (un bouton
 * éteint qui garde le focus ne reçoit plus les touches, Échap comprise). Le focus va au même
 * bouton de la nouvelle fiche, sinon à l'autre, sinon à la fiche elle-même.
 *
 * Rend la ref où noter le sens avant de changer de ligne.
 */
export function useRowFocus(sheet: RefObject<HTMLElement | null>, rowId: string | undefined) {
  const direction = useRef<Direction | null>(null);
  const shown = useRef(rowId);
  useEffect(() => {
    const changed = !!rowId && !!shown.current && shown.current !== rowId;
    shown.current = rowId;
    if (!changed) return;
    const wanted = direction.current;
    direction.current = null;
    const node = sheet.current;
    const active = document.activeElement;
    const lost = focusLost() || (active instanceof HTMLButtonElement && active.disabled);
    if (!node || !lost) return;
    const other: Direction = wanted === 'next' ? 'previous' : 'next';
    for (const name of wanted ? [wanted, other] : []) {
      const button = node.querySelector<HTMLButtonElement>(
        `[data-row-nav="${name}"]:not(:disabled)`,
      );
      if (button) return button.focus();
    }
    // Le volet prend le focus lui-même (`tabIndex={-1}`) ; la page d'une ligne, en attente.
    if (node.hasAttribute('tabindex')) node.focus({ preventScroll: true });
    else restFocus(node);
  }, [sheet, rowId]);
  return direction;
}

/**
 * Touches d'une fiche : Ctrl/⌘ + Entrée ajoute une ligne vierge et l'ouvre, comme dans un
 * formulaire de saisie. Rend vrai si la touche a été traitée.
 */
export function addRowOnSubmit(
  event: { key: string; ctrlKey: boolean; metaKey: boolean },
  addAtEnd: () => void,
): boolean {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return false;
  (document.activeElement as HTMLElement | null)?.blur();
  addAtEnd();
  return true;
}
