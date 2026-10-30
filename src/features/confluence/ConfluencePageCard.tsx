import { FileText, Newspaper } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { ConfluencePage } from '@/lib/confluence';
import { relativeTime } from '@/lib/time';
import { spaceLabel } from './pageMenu';
import './confluence.css';

/** Icône d'une page ou d'un billet de blog. */
export const PageIcon = ({ kind, size = 14 }: { kind: string; size?: number }) =>
  kind === 'blogpost' ? <Newspaper size={size} /> : <FileText size={size} />;

/**
 * Carte d'une page : titre, espace, dernier auteur et date de modification. Entrée ou clic
 * l'ouvrent dans le navigateur ; la touche Menu ouvre son menu (`onKeyDown`).
 */
export function ConfluencePageCard({
  page,
  refreshing = false,
  badge,
  onOpen,
  onKeyDown,
}: {
  page: ConfluencePage;
  refreshing?: boolean;
  /** Pastille facultative à droite du titre (« Suivie », par exemple). */
  badge?: React.ReactNode;
  onOpen: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const space = spaceLabel(page);
  return (
    <div
      className={`confluence-card${refreshing ? ' refreshing' : ''}`}
      contentEditable={false}
      role="link"
      tabIndex={0}
      aria-label={`${page.title} — ouvrir dans Confluence`}
      onClick={onOpen}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="confluence-card-head">
        <span className="confluence-icon">
          <PageIcon kind={page.kind} />
        </span>
        <span className="confluence-space">
          {space ? `${space} · ` : ''}
          {page.siteName}
        </span>
        {badge}
      </div>
      <strong className="confluence-title">{page.title || 'Sans titre'}</strong>
      <span className="confluence-meta">
        {page.kind === 'blogpost' ? 'Billet' : 'Page'}
        {page.author ? ` modifiée par ${page.author}` : ''}
        {page.modified ? ` ${relativeTime(page.modified)}` : ''}
        {page.version ? ` · version ${page.version}` : ''}
      </span>
    </div>
  );
}
