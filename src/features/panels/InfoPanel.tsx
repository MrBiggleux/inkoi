import { AlignLeft, ChevronRight, Tag } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { editorKey, useActiveEditor } from '@/features/editor/activeEditor';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { DocumentStats } from '@/features/writing/DocumentStats';
import { PageDescription } from '@/app/PageDescription';
import { kindInfo } from '@/components/kinds';
import { PageIcon } from '@/components/PageIcon';
import { PageTags } from '@/features/tags/PageTags';
import { useTagUi } from '@/features/tags/store';
import { useLocale, useT } from '@/i18n';
import { relativeTime } from '@/lib/time';
import { editDescription, useDescriptionEditor } from '@/store/descriptionEditor';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { BacklinksPanel } from './BacklinksPanel';
import { useInfoSections, type SectionId } from './infoSections';
import './panels.css';

// Sections chargées à leur première ouverture : le sommaire tire ProseMirror, les étiquettes et
// les versions lisent leurs listes. Astuce React : `lazy` ne télécharge le morceau qu'au premier
// rendu du composant, donc seulement quand sa section est dépliée.
const OutlinePanel = lazy(() =>
  import('./OutlinePanel').then((m) => ({ default: m.OutlinePanel })),
);
const TagsPanel = lazy(() =>
  import('@/features/tags/TagsPanel').then((m) => ({ default: m.TagsPanel })),
);
const VersionsPanel = lazy(() =>
  import('@/features/versions/VersionsPanel').then((m) => ({ default: m.VersionsPanel })),
);

/**
 * Onglet « Infos » (ADR 0019 §2) : ce que l'on sait de la page ouverte, en sections. Les compteurs
 * du document (mots, signes, temps de lecture) en tête, puis le sommaire, les rétroliens, les
 * étiquettes et les versions, qui reprennent tels quels les panneaux du même nom : ceux-ci restent
 * dans le menu Panneaux pour qui veut les ancrer à part.
 *
 * Ligne de base ouverte (ADR 0021 §4) : les compteurs et le sommaire sont ceux de son contenu,
 * dont l'éditeur est alors l'éditeur actif, et les rétroliens sont les siens (§5), pas ceux de sa
 * base. Étiquettes et versions restent celles de la base (§7).
 */
export function InfoPanel() {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  return (
    <div className="side-panel info-panel">
      {editor && <DocumentStats key={editorKey(editor)} editor={editor} />}
      <BoardInfo />
      <Section id="outline" title={t('panels.outline.title')}>
        <OutlinePanel />
      </Section>
      <Section id="backlinks" title={t('panels.backlinks.title')}>
        <BacklinksPanel />
      </Section>
      <Section id="tags" title={t('tags.panel.title')}>
        <TagsPanel />
      </Section>
      <Section id="versions" title={t('versions.panel.title')}>
        <VersionsPanel />
      </Section>
    </div>
  );
}

/**
 * Tableau blanc ouvert (ADR 0023 § 7) : ce que l'en-tête d'une autre page montre autour de son
 * titre (type, date, étiquettes, description), que le sien, posé sur le canevas, ne porte pas ;
 * puis son nombre d'objets et le plan de ses cadres, où un clic amène la vue. Rien pour une
 * autre page.
 */
function BoardInfo() {
  const t = useT();
  const locale = useLocale();
  const currentId = useWorkspace((s) => s.currentId);
  const board = useActiveBoard();
  const open = !!board.pageId && board.pageId === currentId;
  const updatedAt = useWorkspace((s) =>
    open ? s.pages.find((p) => p.id === currentId)?.updatedAt : undefined,
  );
  const hasTags = useLibrary((s) => open && !!s.metas.get(board.pageId!)?.tags.length);
  const hasDescription = useLibrary((s) => open && !!s.metas.get(board.pageId!)?.description);
  // Le champ d'une description ou d'une étiquette disparaît quand on le ferme (Échap, validation) :
  // le focus tomberait sur `<body>`. Il revient à ce que le champ laisse, ou au bouton d'ajout.
  // Astuce React : la valeur d'avant se garde dans une ref écrite par l'effet, comme un
  // `pairwise()` de RxJS sur le signal ; un `useState` de plus redessinerait pour rien.
  const section = useRef<HTMLElement>(null);
  const writing = useDescriptionEditor((s) => open && s.editing === board.pageId);
  const tagging = useTagUi((s) => open && s.editing === board.pageId);
  const field = writing ? 'description' : tagging ? 'tags' : null;
  const lastField = useRef<typeof field>(null);
  useEffect(() => {
    const closed = field ? null : lastField.current;
    lastField.current = field;
    if (!closed) return;
    // À l'image suivante : un clic ailleurs a fermé le champ, et le focus est déjà à sa place.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const kept = closed === 'description' ? '.page-description' : '.page-tag-add';
      const next =
        section.current?.querySelector<HTMLElement>(kept) ??
        section.current?.querySelector<HTMLElement>(`.info-board-add [data-add="${closed}"]`);
      next?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [field]);
  if (!open || !board.pageId) return null;
  const pageId = board.pageId;
  return (
    <section ref={section} className="info-board">
      <p className="info-board-meta">
        <span className="kind-pill kind-whiteboard">
          <PageIcon kind="whiteboard" size={12} />
          <span className="kind-pill-label">{kindInfo('whiteboard').label}</span>
        </span>
        {updatedAt && (
          <span className="faint">
            {t('shell.pageHeader.modified', { time: relativeTime(updatedAt) })}
          </span>
        )}
      </p>
      <PageTags pageId={pageId} />
      <PageDescription pageId={pageId} />
      {(!hasTags || !hasDescription) && (
        <div className="info-board-add">
          {!hasTags && (
            <button
              type="button"
              className="btn small ghost"
              data-add="tags"
              onClick={() => useTagUi.getState().edit(pageId)}
            >
              <Tag size={13} aria-hidden /> {t('tags.addShort')}
            </button>
          )}
          {!hasDescription && (
            <button
              type="button"
              className="btn small ghost"
              data-add="description"
              onClick={() => editDescription(pageId)}
            >
              <AlignLeft size={13} aria-hidden /> {t('shell.description.add')}
            </button>
          )}
        </div>
      )}
      <p className="hint">
        {board.count
          ? t('whiteboard.info.count', {
              count: board.count,
              n: board.count.toLocaleString(locale),
            })
          : t('whiteboard.info.none')}
      </p>
      <h4 className="panel-heading">{t('whiteboard.info.frames')}</h4>
      {board.frames.length ? (
        <ul className="info-board-frames">
          {board.frames.map((frame) => {
            const title = frame.title || t('whiteboard.info.untitledFrame');
            return (
              <li key={frame.id}>
                <button
                  type="button"
                  className="menu-item"
                  title={t('whiteboard.info.goTo', { title })}
                  onClick={() => board.goToFrame(frame.id)}
                >
                  <span className="label">{title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="faint">{t('whiteboard.info.noFrames')}</p>
      )}
    </section>
  );
}

/** Section repliable : son titre est un bouton (Entrée ou Espace), son contenu n'est monté qu'ouverte. */
function Section({ id, title, children }: { id: SectionId; title: string; children: ReactNode }) {
  const open = useInfoSections((s) => s.open[id]);
  const body = `info-section-${id}`;
  return (
    <section className="info-section">
      <h4 className="info-heading">
        <button
          type="button"
          className="info-toggle"
          aria-expanded={open}
          aria-controls={open ? body : undefined}
          onClick={() => useInfoSections.getState().toggle(id)}
        >
          <ChevronRight size={14} aria-hidden />
          <span>{title}</span>
        </button>
      </h4>
      {open && (
        <div id={body} className="info-body">
          <Suspense fallback={null}>{children}</Suspense>
        </div>
      )}
    </section>
  );
}
