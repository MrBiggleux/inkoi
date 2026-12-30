import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { PageIcon } from '@/components/PageIcon';
import { PageCover } from '@/features/cover/PageCover';
import { isPageImageMoving, usePageImageMove } from '@/features/cover/usePageImageMove';
import { useCoverImage } from '@/features/cover/covers';
import { JournalHeader } from '@/features/journal/JournalHeader';
import { LogNav } from '@/features/journal/LogNav';
import { JournalUnlockForm } from '@/features/journal/JournalLock';
import { describeError, useT } from '@/i18n';
import { isAttachmentId } from '@/lib/attachmentId';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import type { Page, PageCover as Cover } from '@/lib/types';
import { lookAttributes, readLook } from '@/features/appearance/model';
import { tabKey } from '@/features/tabs/model';
import { useMoodAttributes } from '@/features/appearance/mood';
import { isReadOnlyPage } from '@/lib/pageKinds';
import { useCoverRequest } from '@/store/coverRequest';
import { useLibrary } from '@/store/library';
import { toast, useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useVersions } from '@/store/versions';
import { useWorkspace } from '@/store/workspace';
import { BookPartNav } from '@/features/book/BookPartNav';
import { PageTags } from '@/features/tags/PageTags';
import { holdFocus } from './focus';
import { PageDescription } from './PageDescription';
import { PageHeader } from './PageHeader';
import { ReadOnlyPage } from './ReadOnlyPage';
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
const DashboardView = lazy(() =>
  import('@/features/dashboard/DashboardView').then((m) => ({ default: m.DashboardView })),
);
const ProjectView = lazy(() =>
  import('@/features/project/ProjectView').then((m) => ({ default: m.ProjectView })),
);
// Aperçu d'une version (V1.3) : chargé à la première ouverture.
const VersionPreview = lazy(() =>
  import('@/features/versions/VersionPreview').then((m) => ({ default: m.VersionPreview })),
);
const FolderView = lazy(() => import('@/features/folders/FolderView'));
const BookView = lazy(() =>
  import('@/features/book/BookView').then((m) => ({ default: m.BookView })),
);
const SpreadsheetView = lazy(() =>
  import('@/features/spreadsheet/SpreadsheetView').then((m) => ({ default: m.SpreadsheetView })),
);
// Tableau blanc (ADR 0023) : son moteur de canevas est dans son propre morceau.
const WhiteboardView = lazy(() =>
  import('@/features/whiteboard/WhiteboardView').then((m) => ({ default: m.WhiteboardView })),
);

function Editor({
  page,
  rowId,
  head,
}: {
  page: Page;
  rowId: string | null;
  /** En-tête de la page, pour la vue qui le pose sur son canevas (tableau blanc). */
  head?: ReactNode;
}) {
  // Type ou schéma d'une version plus récente (#94) : aucun éditeur, donc aucune réécriture.
  if (isReadOnlyPage(page)) return <ReadOnlyPage page={page} />;
  switch (page.kind) {
    case 'document':
      return <DocumentEditor page={page} />;
    case 'notebook':
      return <NotebookEditor page={page} />;
    case 'database':
      // `rowId` : une ligne de la base en pleine page (ADR 0021 §4), rendue par la vue de sa base.
      return <DatabaseView page={page} rowId={rowId} />;
    case 'spreadsheet':
      return <SpreadsheetView page={page} />;
    case 'folder':
      return <FolderView page={page} />;
    case 'diagram':
      return <DiagramEditor page={page} />;
    case 'whiteboard':
      return <WhiteboardView page={page} head={head} />;
    case 'portfolio':
      return <PortfolioView page={page} />;
    case 'book':
      return <BookView page={page} />;
    case 'dashboard':
      return <DashboardView page={page} />;
    case 'project':
      return <ProjectView page={page} />;
  }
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
  // Entrée du journal fermée (#111) : on l'ouvre sur place.
  if (isEngineError(error) && error.code === 'journalLocked')
    return (
      <div className="page page-failure" role="alert">
        <div className="page-failure-box">
          <JournalUnlockForm />
        </div>
      </div>
    );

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
  const currentRowId = useWorkspace((s) => s.currentRowId);
  const revision = useWorkspace((s) => (currentId ? (s.revisions[currentId] ?? 0) : 0));
  const create = useWorkspace((s) => s.create);
  const update = useWorkspace((s) => s.update);
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen);
  const [loaded, setPage] = useState<Page | null>(null);
  /*
   * Révision de la page lue, au moment de sa lecture : c'est elle qui remonte l'article quand la
   * page est rechargée. Celle de `currentId` ne convient pas : tant que la page suivante se
   * charge, `page` est encore l'ancienne, et la révision de la suivante, si elle diffère,
   * remonterait l'ancienne page avec le contenu lu à son ouverture, déjà dépassé.
   */
  const [loadedRevision, setLoadedRevision] = useState(0);
  // Sans page courante, rien n'est affiché : valeur dérivée, sans remise à zéro dans l'effet.
  const page = currentId ? loaded : null;
  // Échec d'ouverture de la page courante (contenu illisible, page disparue…).
  const [failure, setFailure] = useState<{ id: string; error: unknown } | null>(null);
  // Apparence propre à la page (#89) : variables locales sur son conteneur, jamais sur `:root`.
  const appearance = useLibrary((s) =>
    currentId ? s.metas.get(currentId)?.appearance : undefined,
  );
  const pageLook = useMemo(() => readLook(appearance), [appearance]);
  const look = useMemo(() => lookAttributes(pageLook), [pageLook]);
  // Style toujours sombre (ADR 0019 §4) : la page porte sa famille et la palette associée.
  const mood = useMoodAttributes(pageLook);
  // Onglets (#292) : défilement et sélection retrouvés en revenant sur la page.

  useEffect(() => {
    if (!currentId) return;
    let cancelled = false;
    backend.getPage(currentId).then(
      (p) => {
        if (cancelled) return;
        setFailure(null);
        setPage(p);
        setLoadedRevision(revision);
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

  /**
   * « Annuler » du message « Couverture retirée » : remet la couverture d'avant (`previous`),
   * seulement si celle qui est enregistrée est encore celle que le retrait a laissée (`left`).
   * Sinon (une autre image mise en couverture entre-temps, ailleurs ou ici), l'écrire ôterait la
   * dernière citation de cette autre image : rien n'est fait, et c'est dit. Pendant un geste, ou
   * avant que la page ne soit relue après lui, la même garde que pour `changeCover`.
   */
  const undoRemoval = async (id: string, left: Cover | null, previous: Cover | null) => {
    // La lecture attend les écritures en cours de la page (`readAfterWrite`) ; la garde est
    // regardée après elle, juste avant d'écrire.
    const stored = await backend.getPage(id).catch(() => null);
    if (isPageImageMoving(id)) return toast(t('cover.imageMove.busy'));
    if (!stored || !sameCover(stored.cover ?? null, left))
      return toast(t('cover.imageMove.undoGone'));
    setPage((shown) => (shown?.id === id ? { ...shown, cover: previous } : shown));
    void update(id, { cover: previous });
  };

  const changeCover = (cover: Cover | null) => {
    if (!page) return;
    // Image en cours de déplacement vers la couverture ou le contenu, ou page pas encore relue
    // après lui : la couverture affichée ici n'est plus celle qui est enregistrée. L'écrire
    // écraserait celle que le geste vient de poser, et son image ne serait plus citée nulle part.
    if (isPageImageMoving(page.id) || (page.id === currentId && loadedRevision !== revision)) {
      toast(t('cover.imageMove.busy'));
      return;
    }
    const previous = page.cover ?? null;
    setPage({ ...page, cover });
    void update(page.id, { cover });
    // Le bouton « Retirer » disparaît avec le bandeau : le focus revient à la page, pas à
    // `<body>` (docs/UI.md §4).
    if (!cover) holdFocus(null);
    // Une couverture qui cite une pièce jointe vient du contenu de la page (« Mettre en
    // couverture ») : la retirer ou la remplacer ôte la dernière citation de cette image. Rien
    // n'est effacé tout de suite (le fichier reste), et le message offre de revenir en arrière.
    const fromContent = previous?.type === 'image' && isAttachmentId(previous.value);
    if (fromContent && !(cover?.type === 'image' && cover.value === previous.value)) {
      const id = page.id;
      useToasts.getState().push(
        {
          kind: 'info',
          message: t('cover.imageMove.removed'),
          action: {
            label: t('cover.imageMove.undo'),
            run: () => {
              // Le bouton du message disparaît avec lui : même règle pour le focus.
              holdFocus(null);
              void undoRemoval(id, cover, previous);
            },
          },
        },
        8000,
      );
    }
  };

  // Couverture choisie depuis le panneau Apparence (#315) : appliquée à la page ouverte.
  const coverNonce = useCoverRequest((s) => s.nonce);
  const [seenCoverNonce, setSeenCoverNonce] = useState(coverNonce);
  if (coverNonce !== seenCoverNonce) {
    // Astuce React : réagir à un changement pendant le rendu (et non dans un effet) évite un rendu
    // de plus ; l'écriture, elle, part en microtâche, hors du rendu.
    setSeenCoverNonce(coverNonce);
    const { pageId, cover } = useCoverRequest.getState();
    // Un tableau blanc n'a pas de couverture (ADR 0023 § 7) : la demande n'écrit rien.
    if (page && pageId === page.id && !isCanvasPage(page)) {
      setPage({ ...page, cover });
      queueMicrotask(() => void update(page.id, { cover }));
    }
  }

  /*
   * Ligne d'une base en pleine page (ADR 0021 §4) : la base est chargée comme pour sa propre vue,
   * et c'est elle qui affiche la ligne. Passer de la base à l'une de ses lignes ne relit rien :
   * la page, sa révision et l'article restent les mêmes.
   */
  const onPage = !!page && page.id === currentId;
  /*
   * La ligne affichée va avec la page chargée, pas avec la page demandée. Tant que la suivante se
   * charge, `page` est encore l'ancienne : sa ligne reste à l'écran. Sans cela, quitter l'onglet
   * d'une ligne montait toute la vue de sa base le temps du chargement (20 000 lignes dans la
   * base de référence), et la place de l'onglet était renotée d'après cette vue de passage.
   *
   * Astuce React : un état ajusté pendant le rendu (`if (…) set…`) relance aussitôt ce rendu avec
   * la nouvelle valeur ; c'est la façon de garder « la dernière valeur valable » d'une prop.
   */
  const [shownRow, setShownRow] = useState<{ pageId: string; rowId: string | null } | null>(null);
  if (page && onPage && (shownRow?.pageId !== page.id || shownRow.rowId !== currentRowId))
    setShownRow({ pageId: page.id, rowId: currentRowId });
  const rowId = onPage
    ? currentRowId
    : page && shownRow?.pageId === page.id
      ? shownRow.rowId
      : null;
  const rowPage = !!rowId && page?.kind === 'database' && !isReadOnlyPage(page);
  // Adresse d'une ligne là où aucune ne peut s'ouvrir : la page n'est pas une base, ou elle est
  // en lecture seule (schéma plus récent, #94) et rien ne s'y ouvre en écriture. La page s'affiche
  // elle-même, et l'onglet redevient le sien.
  useEffect(() => {
    if (page && onPage && rowId && !rowPage) useWorkspace.getState().open(page.id);
  }, [page, onPage, rowId, rowPage]);

  // Onglets (#292) : défilement et sélection retrouvés en revenant sur la page, ou sur la ligne.
  const { scroller, restore, onScroll } = usePageViewMemory(
    currentId && tabKey({ pageId: currentId, rowId: currentRowId }),
    page && tabKey({ pageId: page.id, rowId: rowPage ? rowId : null }),
  );

  // Version ouverte en aperçu (V1.3) : elle prend la place de la page, qui n'est pas démontée
  // de la mémoire mais n'a plus d'éditeur ouvert ; une autre page la ferme.
  const preview = useVersions((s) => s.preview);
  const previewing = !!preview && preview.pageId === currentId;
  useEffect(() => {
    const open = useVersions.getState().preview;
    if (open && open.pageId !== currentId) useVersions.getState().closePreview();
  }, [currentId]);

  /*
   * Tableau blanc (ADR 0023 § 7, amendement du 29 décembre 2026) : le canevas occupe toute la
   * surface de la page, l'en-tête est posé dessus, et la page n'a pas de couverture. Celle qui
   * est enregistrée (tableau né d'un diagramme, version d'avant) reste dans les données : elle
   * n'est ni affichée, ni réécrite.
   */
  const onCanvas = !!page && isCanvasPage(page) && !rowPage;
  const cover = onCanvas ? null : (page?.cover ?? null);
  const titleOnCover = !!cover?.title;
  const wide =
    page?.kind === 'database' ||
    page?.kind === 'spreadsheet' ||
    page?.kind === 'folder' ||
    page?.kind === 'diagram' ||
    page?.kind === 'whiteboard' ||
    page?.kind === 'portfolio' ||
    page?.kind === 'project' ||
    page?.kind === 'dashboard';

  // Feuille (#315) : seulement pour un document ; ailleurs, la page reste pleine.
  const sheet = !!pageLook.sheet && page?.kind === 'document';
  const data = sheet
    ? look.data
    : Object.fromEntries(
        Object.entries(look.data).filter(
          ([k]) => k !== 'data-look-sheet' && k !== 'data-look-backdrop',
        ),
      );

  if (previewing)
    return (
      <div className="page-scroll">
        <Suspense fallback={<div className="loading-bar" />}>
          <VersionPreview pageId={preview.pageId} versionId={preview.versionId} />
        </Suspense>
      </div>
    );

  return (
    <div
      ref={scroller}
      className={`page-scroll page-look${onCanvas ? ' page-canvas' : ''}`}
      onScroll={onScroll}
      style={look.style}
      {...data}
      {...mood}
      // Papier d'un document : traits portés par les blocs de texte (editor.css, #89).
      data-look-kind={page?.kind}
    >
      <SheetFrame on={sheet}>
        {/* Hors de l'article : la couverture prend toute la largeur, quelle que soit celle du texte. */}
        {/* Une ligne en pleine page a son propre bandeau (`RowPage`), pas celui de sa base. */}
        {page && cover && !rowPage && (
          <PageBanner key={page.id} page={page} cover={cover} onChange={changeCover} wide={wide}>
            {/* Titre sur la couverture : l'en-tête quitte l'article pour se poser sur le bandeau. */}
            {titleOnCover && <PageHeader page={page} onCoverChange={changeCover} onCover />}
          </PageBanner>
        )}
        <AnimatePresence mode="wait">
          {page ? (
            <motion.article
              // Tableau blanc (ADR 0023) : sa vue reste montée quand la page est relue après une
              // synchronisation. Elle reçoit le nouveau contenu par sa prop et relit ses régions,
              // sans perdre la position ni le tracé en cours ; les autres éditeurs sont remontés.
              key={page.kind === 'whiteboard' ? page.id : `${page.id}:${loadedRevision}`}
              ref={restore}
              // Ligne en pleine page : l'article n'est plus la colonne du texte, mais l'hôte de la
              // fiche, qui pose son bandeau sur toute la largeur et sa propre colonne (`.page`).
              className={
                rowPage
                  ? 'page-host'
                  : `page page-${page.kind}${wide ? ' wide' : ''}${onCanvas ? ' on-canvas' : ''}${cover ? ' has-cover' : ''}${titleOnCover ? ' title-on-cover' : ''}`
              }
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              // Sortie immédiate : en mode « wait », la page suivante n'est montée qu'après la
              // sortie de celle-ci ; une sortie animée retardait donc chaque ouverture de sa durée
              // (≈ 200 ms de vide, mesuré). Seule l'entrée s'anime.
              exit={{ opacity: 0, transition: { duration: 0 } }}
            >
              {/* En-tête de la page ; une ligne en pleine page a le sien (`RowHead`). */}
              {/* Tableau blanc : c'est sa vue qui le pose, sur le canevas (`head`, plus bas). */}
              {!titleOnCover && !rowPage && !onCanvas && (
                <PageHeader page={page} onCoverChange={changeCover} />
              )}
              {/* Titre sur la couverture : la description ouvre la page, sous le bandeau. */}
              {titleOnCover && !rowPage && <PageTags pageId={page.id} />}
              {titleOnCover && !rowPage && (
                <PageDescription pageId={page.id} className="below-cover" />
              )}
              {/* Entrée du journal (#110) : humeur, météo, photo et dessin sous le titre. */}
              {!onCanvas && <JournalHeader pageId={page.id} kind={page.kind} />}
              {/* Log du bullet journal (#114) : index, registre futur, mois, jour, voisins. */}
              {!onCanvas && <LogNav pageId={page.id} />}
              {/* Partie d'un livre : position, précédente, suivante, mode lecture. */}
              {!onCanvas && <BookPartNav pageId={page.id} place="top" />}
              <Suspense fallback={<div className="loading-bar" />}>
                <Editor
                  page={page}
                  rowId={rowPage ? rowId : null}
                  head={
                    onCanvas ? (
                      // Tout ce qu'une page pose au-dessus de son contenu : la vue le pose sur
                      // son canevas. Les cartes du bas (partie précédente, suivante) n'ont plus de
                      // bas de page où se poser : le navigateur du haut porte les deux.
                      <>
                        <PageHeader page={page} onCoverChange={changeCover} onCanvas />
                        <JournalHeader pageId={page.id} kind={page.kind} />
                        <LogNav pageId={page.id} />
                        <BookPartNav pageId={page.id} place="top" />
                      </>
                    ) : undefined
                  }
                />
              </Suspense>
              {!onCanvas && <BookPartNav pageId={page.id} place="bottom" />}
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
      </SheetFrame>
    </div>
  );
}

/**
 * Page dont la vue occupe toute la surface, en-tête posé dessus : le tableau blanc que cette
 * version sait ouvrir. Un tableau d'une version plus récente (#94) garde la page ordinaire.
 */
const isCanvasPage = (page: Page) => page.kind === 'whiteboard' && !isReadOnlyPage(page);

/** Même couverture, à l'ordre des clés près (lue du moteur ou gardée par l'interface). */
function sameCover(a: Cover | null, b: Cover | null): boolean {
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([, v]) => v !== undefined && v !== null)
              .sort(([x], [y]) => x.localeCompare(y))
              .map(([k, v]) => [k, stable(v)]),
          )
        : value;
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}

/**
 * Bandeau de couverture d'une page. Son image peut être une pièce jointe (image venue du contenu
 * par « Mettre en couverture ») : le moteur en donne l'adresse. Sur un document modifiable, une
 * image de couverture se déplace dans le contenu (`usePageImageMove`).
 */
function PageBanner({
  page,
  cover,
  onChange,
  wide,
  children,
}: {
  page: Page;
  cover: Cover;
  onChange: (cover: Cover | null) => void;
  wide: boolean;
  children?: ReactNode;
}) {
  const imageUrl = useCoverImage(cover);
  const { toContent } = usePageImageMove(page.id, cover);
  const movable = cover.type === 'image' && page.kind === 'document' && !isReadOnlyPage(page);
  return (
    <PageCover
      cover={cover}
      imageUrl={imageUrl}
      onChange={onChange}
      wide={wide}
      onMoveToContent={movable ? () => void toContent() : undefined}
    >
      {children}
    </PageCover>
  );
}

/** Feuille posée sur l'arrière-plan (#315) ; sans feuille, le contenu reste tel quel. */
function SheetFrame({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <div className="page-sheet">{children}</div> : children;
}
