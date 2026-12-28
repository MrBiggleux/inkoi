import { useMemo, useState, type KeyboardEvent } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { useT } from '@/i18n';
import { foldedIncludes, foldQuery } from '@/lib/fold';
import type { PageSummary } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';

/**
 * Clavier d'un choix (docs/UI.md §4) : les flèches passent du champ à la liste et d'un choix à
 * l'autre, Échap revient d'un pas (`onEscape` : étape précédente, ou abandon du bloc).
 */
export function pickerKeys(event: KeyboardEvent<HTMLDivElement>, onEscape: () => void) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    onEscape();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input, .menu-item')];
  const next =
    stops[
      stops.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1)
    ];
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

/**
 * Choix d'une page dans un bloc encore vide : recherche, les plus récentes d'abord, Entrée prend
 * la première. `accept` dit lesquelles sont proposées (à garder stable : `useCallback`, ou une
 * fonction de module).
 */
export function InlinePagePicker({
  accept,
  label,
  none,
  onPick,
  onCancel,
}: {
  accept: (page: PageSummary) => boolean;
  /** Ce que l'on choisit, au-dessus du champ. */
  label: string;
  /** Message quand aucune page ne convient. */
  none: string;
  onPick: (id: string) => void;
  /** Échap : le bloc, encore vide, est retiré. */
  onCancel: () => void;
}) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const [query, setQuery] = useState('');
  const choices = useMemo(() => {
    const q = foldQuery(query);
    return pages
      .filter((p) => accept(p) && foldedIncludes(p.title || t('common.untitled'), q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 8);
  }, [pages, query, accept, t]);
  return (
    <div className="block-ref-picker" onKeyDown={(e) => pickerKeys(e, onCancel)}>
      <p className="block-ref-step">{label}</p>
      <input
        className="input"
        autoFocus
        value={query}
        placeholder={t('editor.blockRef.searchPage')}
        aria-label={t('editor.blockRef.searchPage')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && choices[0]) {
            e.preventDefault();
            onPick(choices[0].id);
          }
        }}
      />
      {choices.length === 0 ? (
        <p className="hint">{none}</p>
      ) : (
        <div className="block-ref-choices" role="list">
          {choices.map((p) => (
            <button
              key={p.id}
              type="button"
              role="listitem"
              className="menu-item"
              onClick={() => onPick(p.id)}
            >
              <PageIcon kind={p.kind} icon={p.icon} size={16} />
              <span className="block-ref-choice-text">{p.title || t('common.untitled')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
