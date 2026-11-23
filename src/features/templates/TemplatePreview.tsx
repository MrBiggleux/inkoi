import { paperDataUri } from '@/features/ink/paper';
import type { NotebookContent, PageKind } from '@/lib/types';

/** Miniature stylisée d'un modèle, selon le type de page. */
export function TemplatePreview({ kind, content }: { kind: PageKind; content?: unknown }) {
  if (kind === 'notebook') {
    const notebook = content as NotebookContent | undefined;
    return (
      <div className="tpl-preview notebook">
        <img src={paperDataUri(notebook?.paper ?? 'lined', notebook?.paperColor)} alt="" />
      </div>
    );
  }
  if (kind === 'database') {
    return (
      <div className="tpl-preview database">
        {[3, 2, 1].map((cards, col) => (
          <div key={col} className="mini-column">
            <span className="mini-head" data-col={col} />
            {Array.from({ length: cards }, (_, i) => (
              <span key={i} className="mini-card" />
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (kind === 'spreadsheet') {
    return (
      <div className="tpl-preview spreadsheet">
        <div className="mini-grid">
          {Array.from({ length: 15 }, (_, i) => (
            <span key={i} className={i < 3 ? 'head' : ''} />
          ))}
        </div>
        <div className="mini-bars">
          {[60, 85, 40, 70].map((h, i) => (
            <span key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
    );
  }
  if (kind === 'book') {
    return (
      <div className="tpl-preview book">
        <div className="leaf">
          <span className="heading" />
          <span />
          <span />
          <span className="short" />
        </div>
        <div className="leaf">
          <span />
          <span />
          <span />
          <span />
          <span className="short" />
        </div>
      </div>
    );
  }
  if (kind === 'folder') {
    return (
      <div className="tpl-preview folder">
        <span />
        <span />
        <span />
      </div>
    );
  }
  return (
    <div className="tpl-preview document">
      <span className="line title" />
      <span className="line" />
      <span className="line short" />
      <span className="check" />
      <span className="check" />
    </div>
  );
}
