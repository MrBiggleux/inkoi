import { lookAttributes, readLook } from '@/features/appearance/model';
import { coverStyle } from '@/features/cover/covers';
import { paperDataUri } from '@/features/ink/paper';
import { CoverFace } from '@/features/library/CoverFace';
import { bookCover } from '@/features/library/model';
import type { NotebookContent, PageCover, PageKind } from '@/lib/types';
import '@/features/library/library.css';

/** Ce que l'aperçu lit d'un modèle (du catalogue, construit, ou personnel). */
export interface PreviewPage {
  kind: PageKind;
  title: string;
  icon?: string | null;
  content?: unknown;
  cover?: PageCover;
  appearance?: Record<string, unknown>;
}

/**
 * Aperçu d'un modèle (#117), tiré du modèle lui-même : une page miniature avec son apparence
 * (police, papier, accent, fond, feuille), sa couverture et son titre, et à côté sa couverture de
 * bibliothèque. Les variables de l'apparence sont celles de la vraie page (`lookAttributes`,
 * `shell.css`) : même rendu en clair, en sombre, et effacé par le contraste élevé.
 */
export function TemplatePreview({ page }: { page: PreviewPage }) {
  const look = readLook(page.appearance);
  const { style, data } = lookAttributes(look);
  // La feuille et son arrière-plan vont au « bureau » ; le reste à la page.
  const { 'data-look-sheet': sheet, 'data-look-backdrop': backdrop, ...pageData } = data;
  const hasCover = !!(page.appearance && 'cover' in page.appearance);
  return (
    <div
      className={`tpl-preview page-look kind-${page.kind}`}
      style={style}
      data-look-sheet={sheet}
      data-look-backdrop={backdrop}
      aria-hidden
    >
      {page.kind === 'notebook' ? (
        <NotebookSheet content={page.content as NotebookContent | undefined} />
      ) : (
        <div className="tpl-page page-look" style={style} {...pageData}>
          {page.cover && <span className="tpl-cover" style={coverStyle(page.cover)} />}
          <span className="tpl-title">
            {page.icon && <span className="tpl-icon">{page.icon}</span>}
            {page.title}
          </span>
          <PageBody kind={page.kind} />
        </div>
      )}
      {hasCover && (
        <span className="tpl-book">
          <CoverFace
            cover={bookCover(page.title, page.appearance)}
            title={page.title}
            kind={page.kind}
            icon={page.icon ?? null}
            pageId=""
            updatedAt=""
          />
        </span>
      )}
    </div>
  );
}

function NotebookSheet({ content }: { content?: NotebookContent }) {
  return (
    <img
      className="tpl-paper"
      src={paperDataUri(content?.paper ?? 'lined', content?.paperColor)}
      alt=""
    />
  );
}

/** Silhouette du contenu selon le type de page. */
function PageBody({ kind }: { kind: PageKind }) {
  if (kind === 'database')
    return (
      <span className="mini-board">
        {[3, 2, 1].map((cards, col) => (
          <span key={col} className="mini-column">
            <span className="mini-head" data-col={col} />
            {Array.from({ length: cards }, (_, i) => (
              <span key={i} className="mini-card" />
            ))}
          </span>
        ))}
      </span>
    );
  if (kind === 'spreadsheet')
    return (
      <span className="mini-sheet">
        <span className="mini-grid">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className={i < 3 ? 'head' : ''} />
          ))}
        </span>
        <span className="mini-bars">
          {[60, 85, 40, 70].map((h, i) => (
            <span key={i} style={{ height: `${h}%` }} />
          ))}
        </span>
      </span>
    );
  if (kind === 'project')
    // Projet (C2.4) : avancement des jalons, puis les pages du projet.
    return (
      <span className="mini-project">
        <span className="mini-progress">
          <span />
        </span>
        <span className="mini-milestones">
          <span className="done" />
          <span />
          <span />
        </span>
        <span className="mini-pages">
          <span />
          <span />
          <span />
        </span>
      </span>
    );
  if (kind === 'folder')
    return (
      <span className="mini-folder">
        <span />
        <span />
        <span />
      </span>
    );
  return (
    <span className="mini-doc">
      <span className="line" />
      <span className="line short" />
      <span className="check" />
      <span className="check" />
      {kind === 'book' && <span className="line short" />}
    </span>
  );
}
