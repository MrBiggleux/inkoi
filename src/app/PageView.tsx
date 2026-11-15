import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { PageCover } from '@/features/cover/PageCover';
import { backend } from '@/lib/backend';
import type { Page, PageCover as Cover } from '@/lib/types';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { FolderView } from './FolderView';
import { PageHeader } from './PageHeader';

// Chargés à la demande : chaque éditeur n'est téléchargé qu'à sa première utilisation.
const DocumentEditor = lazy(() =>
  import('@/features/editor/DocumentEditor').then((m) => ({ default: m.DocumentEditor })),
);
const NotebookEditor = lazy(() =>
  import('@/features/ink/NotebookEditor').then((m) => ({ default: m.NotebookEditor })),
);
const DatabaseView = lazy(() =>
  import('@/features/database/DatabaseView').then((m) => ({ default: m.DatabaseView })),
);
const DiagramEditor = lazy(() =>
  import('@/features/diagram/DiagramEditor').then((m) => ({ default: m.DiagramEditor })),
);
const PortfolioView = lazy(() =>
  import('@/features/portfolio/PortfolioView').then((m) => ({ default: m.PortfolioView })),
);
const SpreadsheetView = lazy(() =>
  import('@/features/spreadsheet/SpreadsheetView').then((m) => ({ default: m.SpreadsheetView })),
);

function Editor({ page }: { page: Page }) {
  switch (page.kind) {
    case 'document':
      return <DocumentEditor page={page} />;
    case 'notebook':
      return <NotebookEditor page={page} />;
    case 'database':
      return <DatabaseView page={page} />;
    case 'spreadsheet':
      return <SpreadsheetView page={page} />;
    case 'folder':
      return <FolderView page={page} />;
    case 'diagram':
      return <DiagramEditor page={page} />;
    case 'portfolio':
      return <PortfolioView page={page} />;
  }
}

export function PageView() {
  const currentId = useWorkspace((s) => s.currentId);
  const revision = useWorkspace((s) => (currentId ? (s.revisions[currentId] ?? 0) : 0));
  const create = useWorkspace((s) => s.create);
  const update = useWorkspace((s) => s.update);
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen);
  const [page, setPage] = useState<Page | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!currentId) setPage(null);
    else void backend.getPage(currentId).then((p) => !cancelled && setPage(p));
    return () => {
      cancelled = true;
    };
  }, [currentId, revision]);

  const changeCover = (cover: Cover | null) => {
    if (!page) return;
    setPage({ ...page, cover });
    void update(page.id, { cover });
  };

  const wide =
    page?.kind === 'database' ||
    page?.kind === 'spreadsheet' ||
    page?.kind === 'folder' ||
    page?.kind === 'diagram' ||
    page?.kind === 'portfolio';

  return (
    <div className="page-scroll">
      {/* Hors de l'article : la couverture prend toute la largeur, quelle que soit celle du texte. */}
      {page?.cover && <PageCover key={page.id} cover={page.cover} onChange={changeCover} />}
      <AnimatePresence mode="wait">
        {page ? (
          <motion.article
            key={`${page.id}:${revision}`}
            className={`page page-${page.kind}${wide ? ' wide' : ''}${page.cover ? ' has-cover' : ''}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
          >
            <PageHeader page={page} onCoverChange={changeCover} />
            <Suspense fallback={<div className="loading-bar" />}>
              <Editor page={page} />
            </Suspense>
          </motion.article>
        ) : (
          <motion.div
            key="empty"
            className="empty-state"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <img src="/icon.svg" alt="" />
            <h1>Aucune page ouverte</h1>
            <p className="muted">Créez une page vierge ou partez d'un modèle.</p>
            <div className="row">
              {(['document', 'notebook', 'database', 'spreadsheet'] as const).map((kind) => (
                <button key={kind} className="btn" onClick={() => create(kind)}>
                  <PageIcon kind={kind} size={15} />{' '}
                  {kind === 'document'
                    ? 'Document'
                    : kind === 'notebook'
                      ? 'Carnet'
                      : kind === 'database'
                        ? 'Base'
                        : 'Tableur'}
                </button>
              ))}
              <button className="btn primary" onClick={() => setTemplatesOpen(true)}>
                Modèles…
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
