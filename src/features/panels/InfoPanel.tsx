import { ChevronRight } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { editorKey, useActiveEditor } from '@/features/editor/activeEditor';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { DocumentStats } from '@/features/writing/DocumentStats';
import { useLocale, useT } from '@/i18n';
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
 * Tableau blanc ouvert (ADR 0023 § 7) : son nombre d'objets, et le plan de ses cadres ; un clic
 * sur un cadre y amène la vue. Rien pour une autre page.
 */
function BoardInfo() {
  const t = useT();
  const locale = useLocale();
  const currentId = useWorkspace((s) => s.currentId);
  const board = useActiveBoard();
  if (!board.pageId || board.pageId !== currentId) return null;
  return (
    <section className="info-board">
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
