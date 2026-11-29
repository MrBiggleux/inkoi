import { ChevronDown, ChevronUp, Copy, Maximize2, Minimize2, Plus, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { backend } from '@/lib/backend';
import { relativeTime } from '@/lib/time';
import { useUiStore } from '@/store/ui';
import { Cell } from './Cell';
import { useDatabase } from './context';
import type { CellValue } from './model';
import { PropertyIcon } from './icons';
import { addRow, deleteRow, duplicateRow } from './ops';
import { RowHead } from './RowHead';
import { rowCover } from './rowLook';
import { titleProperty } from './values';
import { readRowLayout } from '@/features/recipes/model';
import { RecipeChips, RecipePhoto, RecipePrintButton } from '@/features/recipes/RecipeParts';
import { askConfirm } from '@/bestiaire/confirm';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';

// L'éditeur des documents n'est chargé qu'à l'ouverture d'une fiche.
const RowContentEditor = lazy(() =>
  import('./RowContentEditor').then((m) => ({ default: m.RowContentEditor })),
);

/** Détail d'une ligne : toutes ses propriétés et son contenu riche (#163), en panneau ou en pleine page. */
export function RowDrawer({ rowId }: { rowId: string | null }) {
  const { pageId, db, view, rows, change, openRow, stageContent, showPreview } = useDatabase();
  // Fiche en pleine page (#163) ; Échap revient au tableau.
  const [expanded, setExpanded] = useState(false);
  const t = useT();
  const setOpenRow = useUiStore((s) => s.setOpenRow);
  const row = db.rows.find((r) => r.id === rowId);
  const title = titleProperty(db);
  // Fiche mise en page (D7.4) : livre de recettes.
  const layout = readRowLayout(db);
  const cover = row ? rowCover(row) : null;
  const close = () => {
    setExpanded(false);
    setOpenRow(null);
  };
  /*
   * Échap quand le focus est hors de la fiche (carte cliquée, titre validé par Entrée : le focus
   * retombe sur la page) : la fiche se ferme quand même. Dans la fiche, `onKeyDown` s'en charge.
   *
   * Astuce React : l'écouteur est posé une fois par fiche ouverte ; il lit `close` par une `ref`
   * mise à jour dans un effet, pour toujours appeler la version du dernier rendu sans se réabonner.
   */
  const drawer = useRef<HTMLElement>(null);
  // Un menu de l'éditeur était-il ouvert quand Échap a été pressée ? (voir `onKeyDownCapture`)
  const editorMenu = useRef(false);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  const open = !!row;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (drawer.current?.contains(e.target as Node)) return;
      // Une liste, un menu ou une fenêtre ouverte par-dessus se ferme d'abord (comme `Modal`) ;
      // de même, le repositionnement de la couverture s'annule avant que la fiche se ferme.
      if (
        document.querySelector(
          '.select-popover, .popover, .context-menu, [aria-modal="true"], .page-cover.repositioning',
        )
      )
        return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  /** Copie la ligne juste après elle, contenu riche compris. */
  const duplicate = async (sourceId: string) => {
    const content = await backend.getRowContent(pageId, sourceId);
    let copyId = '';
    change((d) => {
      const next = duplicateRow(d, sourceId);
      copyId = next.rows[next.rows.findIndex((r) => r.id === sourceId) + 1]?.id ?? '';
      return next;
    });
    if (copyId && content) stageContent(copyId, content);
  };
  // Navigation dans l'ordre de la vue active (filtres et tris compris).
  const index = rows.findIndex((r) => r.id === rowId);
  const previous = index > 0 ? rows[index - 1] : undefined;
  const next = index >= 0 ? rows[index + 1] : undefined;

  /** Ajoute une ligne à la fin de la base et ouvre sa fiche, pour saisir plusieurs lignes d'affilée. */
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

  const props = row && (
    <div className="row-props">
      {db.properties
        .filter((p) => p.id !== title.id)
        .map((p) => (
          <div key={p.id} className="row-prop">
            <span className="row-prop-label">
              <PropertyIcon type={p.type} /> {p.name}
            </span>
            <div className="row-prop-value">
              <Cell row={row} property={p} variant="form" />
            </div>
          </div>
        ))}
    </div>
  );

  return (
    <AnimatePresence>
      {row && (
        <>
          <motion.div
            className="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
          />
          <motion.aside
            ref={drawer}
            key={row.id}
            className={`drawer row-drawer${expanded ? ' row-drawer-full' : ''}`}
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            onKeyDownCapture={(e) => {
              // Lu avant l'éditeur : son menu (commande « / », mention, emoji) se ferme en
              // traitant la touche, et n'est plus là quand elle remonte jusqu'ici.
              if (e.key === 'Escape')
                editorMenu.current = !!document.querySelector('.slash-anchor');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                /*
                 * Un menu de l'éditeur se ferme d'abord. Dans le texte du contenu, ProseMirror
                 * annule toujours le comportement par défaut d'Échap (`captureKeyDown`) :
                 * `defaultPrevented` n'y dit donc rien, et la fiche ne se fermait jamais depuis
                 * son contenu. On s'y fie ailleurs (champ d'un bloc, liste ouverte).
                 */
                const inText = (e.target as Element).classList?.contains('ProseMirror');
                if (inText ? editorMenu.current : e.defaultPrevented) return;
                // Couverture en cours de repositionnement : Échap l'annule (`PageCover`).
                if (e.currentTarget.querySelector('.page-cover.repositioning')) return;
                if (expanded) setExpanded(false);
                else close();
              }
              // Ctrl/⌘ + Entrée : ligne suivante vierge, comme dans un formulaire de saisie.
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                (document.activeElement as HTMLElement | null)?.blur();
                addAtEnd();
              }
            }}
          >
            <header className="drawer-head">
              <span className="faint">{t('database.row.record')}</span>
              {index >= 0 && (
                <span className="faint row-position">
                  {index + 1} / {rows.length}
                </span>
              )}
              <span className="spacer" />
              <button
                className="icon-btn"
                title={t('database.row.previous')}
                disabled={!previous}
                onClick={() => previous && openRow(previous.id)}
              >
                <ChevronUp size={16} />
              </button>
              <button
                className="icon-btn"
                title={t('database.row.next')}
                disabled={!next}
                onClick={() => next && openRow(next.id)}
              >
                <ChevronDown size={16} />
              </button>
              <button
                className="icon-btn"
                title={t(expanded ? 'database.row.collapse' : 'database.row.expand')}
                aria-pressed={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              {layout && <RecipePrintButton pageId={pageId} db={db} row={row} />}
              <button
                className="icon-btn"
                title={t('database.row.duplicate')}
                onClick={() => void duplicate(row.id)}
              >
                <Copy size={15} />
              </button>
              <button
                className="icon-btn"
                title={t('database.delete')}
                onClick={async () => {
                  const ok = await askConfirm({
                    title: t('database.row.deleteTitle'),
                    confirmLabel: t('database.delete'),
                    danger: true,
                  });
                  if (ok) {
                    change((d) => deleteRow(d, row.id));
                    close();
                  }
                }}
              >
                <Trash2 size={15} />
              </button>
              <button className="icon-btn" onClick={close} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </header>
            <div
              className={`drawer-body row-sheet${layout ? ' recipe-sheet' : ''}${cover ? ' has-cover' : ''}`}
            >
              {/* En-tête d'une page (ADR 0021) : couverture, icône, titre. */}
              <RowHead row={row} />
              {/* Recette : sa photo, sauf si c'est la couverture, déjà en bandeau au-dessus. */}
              {layout && cover?.type !== 'image' && (
                <RecipePhoto pageId={pageId} db={db} row={row} />
              )}
              {layout && <RecipeChips db={db} row={row} />}
              {/* Recette : les propriétés se replient sous les pastilles, la recette d'abord. */}
              {layout ? (
                <details className="recipe-props">
                  <summary>{t('recipes.allProperties')}</summary>
                  {props}
                </details>
              ) : (
                props
              )}
              <section className="row-content-section" aria-label={t('database.row.content')}>
                <Suspense fallback={<div className="row-content loading" aria-busy="true" />}>
                  <RowContentEditor
                    key={row.id}
                    pageId={pageId}
                    rowId={row.id}
                    onPreview={(preview) => showPreview(row.id, preview)}
                  />
                </Suspense>
              </section>
              <p className="faint row-dates">
                {t('database.row.dates', {
                  created: relativeTime(row.createdAt),
                  updated: relativeTime(row.updatedAt),
                })}
              </p>
            </div>
            <footer className="drawer-foot">
              <button className="add-row-end" onClick={addAtEnd}>
                <Plus size={15} />
                {t('database.newRow')}
                <span className="kbd">{shortcutText('submit', t)}</span>
              </button>
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
