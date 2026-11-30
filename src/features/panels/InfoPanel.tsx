import { ChevronRight } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { editorKey, useActiveEditor } from '@/features/editor/activeEditor';
import { DocumentStats } from '@/features/writing/DocumentStats';
import { useT } from '@/i18n';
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
 * dont l'éditeur est alors l'éditeur actif. En pleine page, la section des rétroliens n'est pas
 * montrée : ceux d'une ligne ne sont pas encore suivis, et ceux de sa base, affichés là, seraient
 * pris pour les siens. Étiquettes et versions restent celles de la base (§7).
 */
export function InfoPanel() {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  const onRow = useWorkspace((s) => !!s.currentRowId);
  return (
    <div className="side-panel info-panel">
      {editor && <DocumentStats key={editorKey(editor)} editor={editor} />}
      <Section id="outline" title={t('panels.outline.title')}>
        <OutlinePanel />
      </Section>
      {!onRow && (
        <Section id="backlinks" title={t('panels.backlinks.title')}>
          <BacklinksPanel />
        </Section>
      )}
      <Section id="tags" title={t('tags.panel.title')}>
        <TagsPanel />
      </Section>
      <Section id="versions" title={t('versions.panel.title')}>
        <VersionsPanel />
      </Section>
    </div>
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
