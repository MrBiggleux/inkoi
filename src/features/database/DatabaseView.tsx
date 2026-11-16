import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import type { Page } from '@/lib/types';
import { useAgenda } from '@/store/agenda';
import { useUiStore } from '@/store/ui';
import { usePageSaver } from '@/store/workspace';
import { BoardView } from './BoardView';
import { CalendarView } from './CalendarView';
import { DatabaseContext, type DatabaseContextValue } from './context';
import type { DatabaseContent } from './model';
import { activeView, readDatabase, visibleRows } from './ops';
import { RowDrawer } from './RowDrawer';
import { TableView } from './TableView';
import { Toolbar } from './Toolbar';
import './database.css';
import { useT } from '@/i18n';

// Chronologie : chargée à sa première ouverture (vue lourde, ADR 0007).
const TimelineView = lazy(() =>
  import('./TimelineView').then((m) => ({ default: m.TimelineView })),
);

interface DatabaseViewProps {
  page: Page;
  /**
   * Vue affichée dans un document (vue en ligne) : choisie par le bloc, sans changer la vue
   * active de la base elle-même. Un changement de vue est signalé par `onViewChange`.
   */
  viewId?: string | null;
  onViewChange?: (viewId: string) => void;
}

export function DatabaseView({ page, viewId, onViewChange }: DatabaseViewProps) {
  const [db, setDb] = useState<DatabaseContent>(() => readDatabase(page.content));
  const dbRef = useRef(db);
  const [search, setSearch] = useState('');
  const { openRow, setOpenRow } = useUiStore();
  const t = useT();

  const save = usePageSaver<DatabaseContent>(page, 500, (content) =>
    useAgenda.getState().updateDatabase(page.id, content),
  );

  // Les modifications partent de la dernière version (ref) : plusieurs changements
  // rapprochés ne s'écrasent pas, et la sauvegarde reste hors du rendu.
  const change = useCallback(
    (fn: (current: DatabaseContent) => DatabaseContent) => {
      let next = fn(dbRef.current);
      if (next === dbRef.current) return;
      if (onViewChange && next.activeViewId !== dbRef.current.activeViewId) {
        if (next.activeViewId) onViewChange(next.activeViewId);
        next = { ...next, activeViewId: dbRef.current.activeViewId };
        // Seule la vue a changé : rien à enregistrer dans la base.
        if (
          Object.keys(next).every(
            (k) => next[k as keyof DatabaseContent] === dbRef.current[k as keyof DatabaseContent],
          )
        )
          return;
      }
      dbRef.current = next;
      setDb(next);
      save(next);
    },
    [save, onViewChange],
  );

  const view = (viewId && db.views.find((v) => v.id === viewId)) || activeView(db);
  const rows = useMemo(() => visibleRows(db, view, search), [db, view, search]);
  const context = useMemo<DatabaseContextValue>(
    () => ({
      pageId: page.id,
      db,
      view,
      rows,
      change,
      openRow: (rowId) => setOpenRow({ pageId: page.id, rowId }),
    }),
    [page.id, db, view, rows, change, setOpenRow],
  );

  return (
    <DatabaseContext.Provider value={context}>
      <div className="database">
        <Toolbar search={search} onSearch={setSearch} />
        {view.type === 'table' && <TableView />}
        {view.type === 'board' && <BoardView />}
        {view.type === 'calendar' && <CalendarView />}
        {view.type === 'timeline' && (
          <Suspense fallback={<div className="loading-bar" />}>
            <TimelineView />
          </Suspense>
        )}
        {view.type !== 'calendar' && view.type !== 'timeline' && rows.length === 0 && (
          <p className="faint db-empty">
            {t(search || view.filters?.length ? 'database.noMatch' : 'database.noRows')}
          </p>
        )}
      </div>
      <RowDrawer rowId={openRow?.pageId === page.id ? openRow.rowId : null} />
    </DatabaseContext.Provider>
  );
}
