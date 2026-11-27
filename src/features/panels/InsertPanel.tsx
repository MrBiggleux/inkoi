import { Search, Table2 } from 'lucide-react';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { EmptyState } from '@/components/Illustration';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { INSERT_MIME, insertById, insertTableSized } from '@/features/editor/insertBlocks';
import { filterItems } from '@/features/editor/slashCommands';
import { TableGrid } from '@/features/editor/tableGrid';
import { useT } from '@/i18n';
import './panels.css';

/**
 * Panneau « Insérer » (#316), façon Craft : les blocs du menu « / », par groupes. Un clic ou
 * Entrée insère au curseur (dans une nouvelle ligne : le bloc courant n'est pas transformé) ; on
 * peut aussi glisser un élément entre deux blocs de la page. Flèches haut et bas pour parcourir.
 * « Tableau » ouvre une grille pour choisir sa taille.
 */
export function InsertPanel() {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  const [query, setQuery] = useState('');
  const [grid, setGrid] = useState(false);
  // Astuce React : liste recalculée seulement quand la recherche change (et la langue, via `t`).
  const groups = useMemo(() => {
    void t;
    const byGroup = new Map<string, ReturnType<typeof filterItems>>();
    for (const item of filterItems(query)) {
      const group = item.group ?? '';
      byGroup.set(group, [...(byGroup.get(group) ?? []), item]);
    }
    return [...byGroup];
  }, [query, t]);

  if (!editor) return <EmptyState kind="start" compact title={t('panels.insert.noDocument')} />;

  const insert = (key: string) => {
    if (key === 'table') return setGrid((g) => !g);
    editor.commands.focus();
    insertById(editor, key);
  };

  // Flèches : passer d'un élément à l'autre dans tout le panneau.
  const move = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button.insert-item')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = items[index + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  return (
    <div className="side-panel insert-panel">
      <label className="insert-search">
        <Search size={14} aria-hidden />
        <input
          className="input"
          value={query}
          placeholder={t('panels.insert.search')}
          aria-label={t('panels.insert.search')}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <p className="hint">{t('panels.insert.hint')}</p>
      <nav className="insert-groups" aria-label={t('panels.insert.title')} onKeyDown={move}>
        {groups.map(([group, items]) => (
          <section key={group} aria-label={group}>
            <h4 className="panel-heading">{group}</h4>
            {items.map((item) => (
              <div key={item.key}>
                <button
                  type="button"
                  className="panel-action insert-item"
                  draggable
                  aria-expanded={item.key === 'table' ? grid : undefined}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(INSERT_MIME, item.key);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => insert(item.key)}
                >
                  <span className="panel-action-icon" aria-hidden>
                    {item.key === 'table' ? <Table2 size={16} /> : item.icon}
                  </span>
                  <span className="panel-action-text">
                    <strong>{item.title}</strong>
                    {item.hint && <span>{item.hint}</span>}
                  </span>
                </button>
                {item.key === 'table' && grid && (
                  <TableGrid
                    autoFocus
                    onPick={(rows, cols) => {
                      setGrid(false);
                      editor.commands.focus();
                      insertTableSized(editor, rows, cols);
                    }}
                    onCancel={() => setGrid(false)}
                  />
                )}
              </div>
            ))}
          </section>
        ))}
        {!groups.length && <p className="faint">{t('panels.insert.empty')}</p>}
      </nav>
    </div>
  );
}
