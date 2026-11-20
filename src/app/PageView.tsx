import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { PageIcon } from '@/components/PageIcon';
import { PageCover } from '@/features/cover/PageCover';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import type { Page, PageCover as Cover } from '@/lib/types';
import { lookAttributes, readLook } from '@/features/appearance/model';
import { isReadOnlyPage } from '@/lib/pageKinds';
import { useLibrary } from '@/store/library';
import { useUpdates } from '@/store/updates';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { PageDescription } from './PageDescription';
import { PageHeader } from './PageHeader';
import { usePageViewMemory } from './pageViewMemory';
import { Illustration } from '@/components/Illustration';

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
const FolderView = lazy(() => import('@/features/folders/FolderView'));
const SpreadsheetView = lazy(() =>
  import('@/features/spreadsheet/SpreadsheetView').then((m) => ({ default: m.SpreadsheetView })),
);

function Editor({ page }: { page: Page }) {
  // Type ou schéma d'une version plus récente (#94) : aucun éditeur, donc aucune réécriture.
  if (isReadOnlyPage(page)) return <ReadOnlyPage page={page} />;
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

/**
 * Page écrite par une version plus récente d'Inkoi (#94) : son contenu est gardé tel quel (le cœur
 * refuse de le réécrire). Titre, place et corbeille restent utilisables depuis l'en-tête.
 */
function ReadOnlyPage({ page }: { page: Page }) {
  const t = useT();
  return (
    <div className="page-failure-box page-readonly" role="note">
      <strong>{t('pages.readOnly.title')}</strong>
      <p>{t('pages.readOnly.body', { kind: page.kind })}</p>
      <button
        type="button"
        className="btn"
        onClick={() => {
          useUpdates.getState().showDialog(true);
          void useUpdates.getState().check();
        }}
      >
        {t('pages.readOnly.update')}
      </button>
    </div>
  );
}

/**
 * Page qui n'a pas pu être ouverte. Contenu illisible (`corruptContent`) : le cœur l'a mis en
 * quarantaine ; aucun éditeur ne s'ouvre, donc rien ne l'écrase. Repartir d'une page vide est un
 * choix explicite, confirmé.
 */
function PageFailure({ id, error }: { id: string; error: unknown }) {
  const t = useT();
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === id));
  const updateContent = useWorkspace((s) => s.updateContent);
  const corrupt = isEngineError(error) && error.code === 'corruptContent';

  const reset = async () => {
    const ok = await askConfirm({
      title: t('common.corruptPage.reset'),
      message: t('common.corruptPage.resetConfirm'),
      confirmLabel: t('common.corruptPage.reset'),
    });
    if (ok) await updateContent(id, null);
  };

  return (
    <div className="page page-failure" role="alert">
      {summary && (
        <h1 className="page-failure-title">
          <PageIcon kind={summary.kind} icon={summary.icon} size={26} /> {summary.title}
        </h1>
      )}
      <div className="page-failure-box">
        <strong>{corrupt ? t('common.corruptPage.title') : t('common.corruptPage.failed')}</strong>
        <p>{corrupt ? t('common.corruptPage.body') : describeError(error)}</p>
        {corrupt && (
          <button type="button" className="btn" onClick={() => void reset()}>
            {t('common.corruptPage.reset')}
          </button>
        )}
      </div>
    </div>
  );
}

export function PageView() {
  const t = useT();
  const currentId = useWorkspace((s) => s.currentId);
  const revision = useWorkspace((s) => (currentId ? (s.revisions[currentId] ?? 0) : 0));
  const create = useWorkspace((s) => s.create);
  const update = useWorkspace((s) => s.update);
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen);
  const [loaded, setPage] = useState<Page | null>(null);
  // Sans page courante, rien n'est affiché : valeur dérivée, sans remise à zéro dans l'effet.
  const page = currentId ? loaded : null;
  // Échec d'ouverture de la page courante (contenu illisible, page disparue…).
  const [failure, setFailure] = useState<{ id: string; error: unknown } | null>(null);
  // Apparence propre à la page (#89) : variables locales sur son conteneur, jamais sur `:root`.
  const appearance = useLibrary((s) =>
    currentId ? s.metas.get(currentId)?.appearance : undefined,
  );
  const look = useMemo(() => lookAttributes(readLook(appearance)), [appearance]);
  // Onglets (#292) : défilement et sélection retrouvés en revenant sur la page.

  useEffect(() => {
    if (!currentId) return;
    let cancelled = false;
    backend.getPage(currentId).then(
      (p) => {
        if (cancelled) return;
        setFailure(null);
        setPage(p);
      },
      (error: unknown) => {
        if (cancelled) return;
        // Aucune page affichée : aucun éditeur ne peut enregistrer par-dessus.
        setPage(null);
        setFailure({ id: currentId, error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [currentId, revision]);

  const changeCover = (cover: Cover | null) => {
    if (!page) return;
    setPage({ ...page, cover });
    void update(page.id, { cover });
  };

  // Onglets (#292) : défilement et sélection retrouvés en revenant sur la page.
  const { scroller, restore } = usePageViewMemory(currentId, page?.id ?? null);

  const titleOnCover = !!page?.cover?.title;
  const wide =
    page?.kind === 'database' ||
    page?.kind === 'spreadsheet' ||
    page?.kind === 'folder' ||
    page?.kind === 'diagram' ||
    page?.kind === 'portfolio';

  return (
    <div
      ref={scroller}
      className="page-scroll page-look"
      style={look.style}
      {...look.data}
      // Papier d'un document : traits portés par les blocs de texte (editor.css, #89).
      data-look-kind={page?.kind}
    >
      {/* Hors de l'article : la couverture prend toute la largeur, quelle que soit celle du texte. */}
      {page?.cover && (
        <PageCover key={page.id} cover={page.cover} onChange={changeCover} wide={wide}>
          {/* Titre sur la couverture : l'en-tête quitte l'article pour se poser sur le bandeau. */}
          {titleOnCover && <PageHeader page={page} onCoverChange={changeCover} onCover />}
        </PageCover>
      )}
      <AnimatePresence mode="wait">
        {page ? (
          <motion.article
            key={`${page.id}:${revision}`}
            ref={restore}
            className={`page page-${page.kind}${wide ? ' wide' : ''}${page.cover ? ' has-cover' : ''}${titleOnCover ? ' title-on-cover' : ''}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
          >
            {!titleOnCover && <PageHeader page={page} onCoverChange={changeCover} />}
            {/* Titre sur la couverture : la description ouvre la page, sous le bandeau. */}
            {titleOnCover && <PageDescription pageId={page.id} className="below-cover" />}
            <Suspense fallback={<div className="loading-bar" />}>
              <Editor page={page} />
            </Suspense>
          </motion.article>
        ) : failure && failure.id === currentId ? (
          <motion.div
            key={`failure:${failure.id}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <PageFailure id={failure.id} error={failure.error} />
          </motion.div>
        ) : (
          <motion.div
            key="empty"
            className="empty-state"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <Illustration kind="start" size={180} />
            <h1>{t('shell.pageView.emptyTitle')}</h1>
            <p className="muted">{t('shell.pageView.emptyHint')}</p>
            <div className="row">
              {(['document', 'notebook', 'database', 'spreadsheet'] as const).map((kind) => (
                <button key={kind} className="btn" onClick={() => create(kind)}>
                  <PageIcon kind={kind} size={15} /> {t(`shell.pageView.quick.${kind}`)}
                </button>
              ))}
              <button className="btn primary" onClick={() => setTemplatesOpen(true)}>
                {t('shell.pageView.templates')}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
