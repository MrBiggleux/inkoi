import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Page } from '@/lib/types';
import { useAgenda } from '@/store/agenda';
import { openRowAsPage, openRowInTab } from '@/store/rowTarget';
import { useUiStore } from '@/store/ui';
import { usePageSaver } from '@/store/workspace';
import { BoardView } from './BoardView';
import { FormView } from './FormView';
import { CalendarView } from './CalendarView';
import { DatabaseContext, type DatabaseContextValue } from './context';
import type { DatabaseContent, Row } from './model';
import { activeView, readDatabase, setRowPreview, visibleRows } from './ops';
import { RowDrawer } from './RowDrawer';
import { RowPage } from './RowPage';
import { baseHeld, onRowWritten, withGesture } from './rowSync';
import { useRowTabs } from './rowTabs';
import { TableView } from './TableView';
import { Toolbar } from './Toolbar';
import './database.css';
import { useT } from '@/i18n';
import { useRelatedDatabases } from './useRelatedDatabases';
import { forgetBrokenImages, forgetContentImage, openContentImages } from './cardImage';

// Chronologie : chargée à sa première ouverture (vue lourde, ADR 0007).
const TimelineView = lazy(() =>
  import('./TimelineView').then((m) => ({ default: m.TimelineView })),
);
// Vues en cartes (#288) : chargées ensemble à la première ouverture de l'une d'elles.
const GalleryView = lazy(() => import('./CardViews').then((m) => ({ default: m.GalleryView })));
const ListView = lazy(() => import('./CardViews').then((m) => ({ default: m.ListView })));
const BlogView = lazy(() => import('./CardViews').then((m) => ({ default: m.BlogView })));
const KNOWN_VIEWS = new Set([
  'table',
  'board',
  'calendar',
  'timeline',
  'gallery',
  'list',
  'blog',
  'form',
]);

interface DatabaseViewProps {
  page: Page;
  /**
   * Vue affichée dans un document (vue en ligne) : choisie par le bloc, sans changer la vue
   * active de la base elle-même. Un changement de vue est signalé par `onViewChange`.
   */
  viewId?: string | null;
  onViewChange?: (viewId: string) => void;
  /**
   * Ligne à afficher seule, en pleine page (ADR 0021 §4), à la place des vues. La base reste
   * montée : la ligne écrit par elle, et revenir à la base ne relit rien.
   */
  rowId?: string | null;
}

export function DatabaseView({ page, viewId, onViewChange, rowId = null }: DatabaseViewProps) {
  const [db, setDb] = useState<DatabaseContent>(() => readDatabase(page.content));
  const dbRef = useRef(db);
  const [search, setSearch] = useState('');
  // Sélecteur étroit : ouvrir la palette ou les réglages ne redessine pas toute la base.
  const openRow = useUiStore((s) => s.openRow);
  const { setOpenRow } = useUiStore.getState();
  const t = useT();

  // Contenus riches de lignes copiées (#163), joints à la prochaine sauvegarde envoyée puis
  // oubliés : la vue ne garde jamais le contenu des lignes (il serait vite périmé).
  const staged = useRef(new Map<string, unknown>());
  // Pendant qu'une ligne est réécrite par le cœur (`rowSync.ts`), l'enregistrement attend, puis
  // part avec la base telle qu'elle est alors : la ligne réécrite comprise.
  const save = usePageSaver<DatabaseContent>(
    page,
    500,
    (content) => {
      for (const row of content.rows) if (row.content !== undefined) staged.current.delete(row.id);
      useAgenda.getState().updateDatabase(page.id, content);
    },
    { wait: () => baseHeld(page.id), latest: () => withStaged(dbRef.current) },
  );
  const withStaged = useCallback((db: DatabaseContent): DatabaseContent => {
    if (!staged.current.size) return db;
    return {
      ...db,
      rows: db.rows.map((r) =>
        staged.current.has(r.id) ? { ...r, content: staged.current.get(r.id) } : r,
      ),
    };
  }, []);

  // Les modifications partent de la dernière version (ref) : plusieurs changements
  // rapprochés ne s'écrasent pas, et la sauvegarde reste hors du rendu.
  // Vue affichée par ce bloc (vue en ligne) : comparée au choix de l'onglet, et non à la vue
  // active de la base. Sans cela, revenir sur la vue active de la base ne changeait rien.
  const shownRef = useRef<string | null>(null);
  const change = useCallback(
    (fn: (current: DatabaseContent) => DatabaseContent) => {
      let next = fn(dbRef.current);
      if (next === dbRef.current) return;
      const shown = shownRef.current ?? dbRef.current.activeViewId;
      if (
        onViewChange &&
        (next.activeViewId !== dbRef.current.activeViewId || next.activeViewId !== shown)
      ) {
        if (next.activeViewId && next.activeViewId !== shown) onViewChange(next.activeViewId);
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
      save(withStaged(next));
    },
    [save, onViewChange, withStaged],
  );
  // Contenu riche d'une ligne (copie) à enregistrer avec la base.
  const stageContent = useCallback(
    (rowId: string, content: unknown) => {
      staged.current.set(rowId, content);
      save(withStaged(dbRef.current));
    },
    [save, withStaged],
  );
  // Ligne réécrite par le cœur (image déplacée entre son contenu et sa couverture), dans cette vue
  // comme dans toute autre de la même base, sans rien enregistrer. Seul ce que le geste a changé
  // est repris (couverture, date, aperçu) : une modification de la même ligne faite pendant le
  // geste (titre renommé, cellule), encore à enregistrer, reste.
  useEffect(() => {
    return onRowWritten(page.id, (written) => {
      const current = dbRef.current;
      if (!current.rows.some((r) => r.id === written.id)) return;
      const next = {
        ...current,
        rows: current.rows.map((r) => (r.id === written.id ? withGesture(r, written) : r)),
      };
      dbRef.current = next;
      setDb(next);
    });
  }, [page.id]);
  // Base ouverte ou relue (contenu reçu, version restaurée : la vue est remontée) : ses images en
  // échec sont réessayées (pas celles des autres bases), et les images lues dans ses fiches
  // oubliées à sa fermeture.
  useEffect(() => {
    forgetBrokenImages(page.id);
    return openContentImages(page.id);
  }, [page.id]);
  // Aperçu d'une carte après l'enregistrement de son contenu : affiché, rien à enregistrer.
  const showPreview = useCallback(
    (rowId: string, preview: Row['preview']) => {
      // Contenu enregistré : une image lue dans le contenu (`image: true`) se relira.
      forgetContentImage(page.id, rowId);
      const next = setRowPreview(dbRef.current, rowId, preview);
      dbRef.current = next;
      setDb(next);
    },
    [page.id],
  );

  const view = (viewId && db.views.find((v) => v.id === viewId)) || activeView(db);
  useEffect(() => {
    shownRef.current = view.id;
  }, [view.id]);
  // Astuce React : `useDeferredValue` laisse le champ de recherche se mettre à jour d'abord ; le
  // filtrage des lignes (20 000 dans la base de référence) suit dans un rendu de moindre priorité.
  const query = useDeferredValue(search);
  // Relations et cumuls (#128) : les bases liées comptent dans le calcul des lignes visibles.
  const related = useRelatedDatabases(page.id, db);
  // Onglets des lignes de cette base : libellés du jour, lignes disparues refermées.
  useRowTabs(page.id, db, dbRef);
  const rowPage = !!rowId;
  const rows = useMemo(
    () => visibleRows(db, view, query),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `related` : bases liées relues
    [db, view, query, related],
  );
  const context = useMemo<DatabaseContextValue>(
    () => ({
      pageId: page.id,
      db,
      view,
      rows,
      change,
      stageContent,
      showPreview,
      openRow: (id, how) => {
        if (how === 'tab') openRowInTab(page.id, id);
        // Depuis une ligne en pleine page (voisine, ligne liée, nouvelle ligne) : à sa place.
        else if (rowPage) openRowAsPage(page.id, id);
        else setOpenRow({ pageId: page.id, rowId: id });
      },
    }),
    [page.id, db, view, rows, change, stageContent, showPreview, setOpenRow, rowPage],
  );

  // Ligne en pleine page : elle seule, sans la barre ni les vues de la base, ni le volet.
  if (rowId)
    return (
      <DatabaseContext.Provider value={context}>
        <RowPage rowId={rowId} />
      </DatabaseContext.Provider>
    );

  return (
    <DatabaseContext.Provider value={context}>
      <div className="database">
        <Toolbar search={search} onSearch={setSearch} />
        {(view.type === 'table' || !KNOWN_VIEWS.has(view.type)) && <TableView />}
        {view.type === 'board' && <BoardView />}
        {view.type === 'calendar' && <CalendarView />}
        {view.type === 'form' && <FormView />}
        {view.type === 'timeline' && (
          <Suspense fallback={<div className="loading-bar" />}>
            <TimelineView />
          </Suspense>
        )}
        {(view.type === 'gallery' || view.type === 'list' || view.type === 'blog') && (
          <Suspense fallback={<div className="loading-bar" />}>
            {view.type === 'gallery' && <GalleryView />}
            {view.type === 'list' && <ListView />}
            {view.type === 'blog' && <BlogView />}
          </Suspense>
        )}
        {view.type !== 'calendar' &&
          view.type !== 'timeline' &&
          view.type !== 'gallery' &&
          view.type !== 'list' &&
          view.type !== 'blog' &&
          view.type !== 'form' &&
          rows.length === 0 && (
            <p className="faint db-empty">
              {t(search || view.filters?.length ? 'database.noMatch' : 'database.noRows')}
            </p>
          )}
      </div>
      <RowDrawer rowId={openRow?.pageId === page.id ? openRow.rowId : null} />
    </DatabaseContext.Provider>
  );
}
