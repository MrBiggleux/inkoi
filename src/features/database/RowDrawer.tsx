import { ChevronDown, ChevronUp, Copy, Plus, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { relativeTime } from '@/lib/time';
import { useUiStore } from '@/store/ui';
import { Cell } from './Cell';
import { useDatabase } from './context';
import { PropertyIcon } from './icons';
import { addRow, deleteRow, duplicateRow, setCell, updateRow } from './ops';
import { titleProperty } from './values';
import { askConfirm } from '@/bestiaire/confirm';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';

/** Détail d'une ligne : toutes ses propriétés et des notes libres. */
export function RowDrawer({ rowId }: { rowId: string | null }) {
  const { db, view, rows, change, openRow } = useDatabase();
  const t = useT();
  const setOpenRow = useUiStore((s) => s.setOpenRow);
  const row = db.rows.find((r) => r.id === rowId);
  const title = titleProperty(db);
  const close = () => setOpenRow(null);
  // Navigation dans l'ordre de la vue active (filtres et tris compris).
  const index = rows.findIndex((r) => r.id === rowId);
  const previous = index > 0 ? rows[index - 1] : undefined;
  const next = index >= 0 ? rows[index + 1] : undefined;

  /** Ajoute une ligne à la fin de la base et ouvre sa fiche, pour saisir plusieurs lignes d'affilée. */
  const addAtEnd = () => {
    // Dans le kanban, la nouvelle carte rejoint la colonne de la fiche en cours plutôt que « Sans statut ».
    const group =
      view.type === 'board' && view.groupBy && row ? row.cells[view.groupBy] : undefined;
    let id = '';
    change((d) => {
      const [updated, created] = addRow(
        d,
        group !== undefined && view.groupBy ? { [view.groupBy]: group } : {},
      );
      id = created.id;
      return updated;
    });
    openRow(id);
  };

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
            key={row.id}
            className="drawer row-drawer"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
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
                title={t('database.row.duplicate')}
                onClick={() => change((d) => duplicateRow(d, row.id))}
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
            <div className="drawer-body">
              <input
                className="row-title"
                autoFocus={!row.cells[title.id]}
                placeholder={t('database.untitled')}
                defaultValue={String(row.cells[title.id] ?? '')}
                onBlur={(e) =>
                  change((d) => setCell(d, row.id, title.id, e.target.value.trim() || null))
                }
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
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
              <label className="field">
                <span>{t('database.row.notes')}</span>
                <textarea
                  className="input"
                  rows={8}
                  placeholder={t('database.row.notesPlaceholder')}
                  defaultValue={row.notes ?? ''}
                  onBlur={(e) => change((d) => updateRow(d, row.id, { notes: e.target.value }))}
                />
              </label>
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
