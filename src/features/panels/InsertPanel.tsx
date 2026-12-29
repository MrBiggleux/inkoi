import {
  CalendarDays,
  Frame,
  Grid2x2,
  HeartHandshake,
  ImagePlus,
  RotateCcw,
  Search,
  Sticker,
  StickyNote,
  Table2,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { EmptyState } from '@/components/Illustration';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { INSERT_MIME, insertById, insertTableSized } from '@/features/editor/insertBlocks';
import { filterItems } from '@/features/editor/slashCommands';
import { TableGrid } from '@/features/editor/tableGrid';
import {
  BOARD_TEMPLATES,
  useActiveBoard,
  type BoardInsert,
  type BoardTemplateId,
} from '@/features/whiteboard/activeBoard';
import { useT } from '@/i18n';
import { useDecor } from '@/store/decor';
import { useWorkspace } from '@/store/workspace';
import './panels.css';

// Astuce React : `lazy` charge la bibliothèque de formes à la première ouverture de l'onglet
// devant un tableau, pas avec la coque (comme une vue lourde de `PageView`).
const ShapeLibrary = lazy(() => import('@/features/whiteboard/ShapeLibrary'));

/** Flèches haut et bas : d'un élément à l'autre dans tout le panneau. */
function moveBetweenItems(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button.insert-item')];
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = items[index + (e.key === 'ArrowDown' ? 1 : -1)];
  if (next) {
    e.preventDefault();
    next.focus();
  }
}

/** Ouvre la fenêtre des décorations, qui pose sur le tableau ouvert. */
const openPicker = () => useDecor.getState().openPicker();

const TEMPLATE_ICONS: Record<BoardTemplateId, LucideIcon> = {
  retrospective: RotateCcw,
  swot: Grid2x2,
  empathie: HeartHandshake,
  semaineTableau: CalendarDays,
};

/**
 * Onglet « Insérer » devant un tableau blanc (ADR 0023 § 7) : post-its, texte, cadre, images,
 * modèles (lot W1.8), et la bibliothèque de formes des diagrammes (lot W1.4). Un clic pose
 * l'objet au milieu de ce que l'on voit, et le focus va dans son texte ; une forme se glisse aussi
 * sur le tableau. Un modèle se pose en groupe, choisi : le focus va à sa sélection.
 *
 * Tableau en lecture seule (il attend son journal) : rien ne s'y pose, modèles compris, et le
 * panneau le dit à la place de ses entrées.
 */
function BoardInsertPanel() {
  const t = useT();
  const board = useActiveBoard();
  if (board.locked)
    return <EmptyState kind="start" compact title={t('whiteboard.insert.locked')} />;
  const item = (
    key: string,
    icon: ReactNode,
    title: string,
    hint: string | null,
    run: () => void,
  ) => (
    <button key={key} type="button" className="panel-action insert-item" onClick={run}>
      <span className="panel-action-icon" aria-hidden>
        {icon}
      </span>
      <span className="panel-action-text">
        <strong>{title}</strong>
        {hint && <span>{hint}</span>}
      </span>
    </button>
  );
  const basic = (what: Extract<BoardInsert, string>, icon: ReactNode) =>
    item(what, icon, t(`whiteboard.insert.${what}`), t(`whiteboard.insert.${what}Hint`), () =>
      board.insert(what),
    );
  return (
    <div className="side-panel insert-panel">
      <nav
        className="insert-groups"
        aria-label={t('whiteboard.insert.title')}
        onKeyDown={moveBetweenItems}
      >
        <section aria-label={t('whiteboard.insert.basics')}>
          <h4 className="panel-heading">{t('whiteboard.insert.basics')}</h4>
          {basic('note', <StickyNote size={16} />)}
          {basic('text', <Type size={16} />)}
          {basic('frame', <Frame size={16} />)}
        </section>
        <section aria-label={t('whiteboard.insert.media')}>
          <h4 className="panel-heading">{t('whiteboard.insert.media')}</h4>
          {item(
            'image',
            <ImagePlus size={16} />,
            t('whiteboard.insert.image'),
            t('whiteboard.insert.imageHint'),
            board.pickImage,
          )}
          {item(
            'decoration',
            <Sticker size={16} />,
            t('decor.title'),
            t('whiteboard.insert.decorationHint'),
            openPicker,
          )}
        </section>
        {/* Même motif que les sections du dessus : une ligne par modèle, son nom (celui du
            catalogue) et ce qu'il pose. Avant la bibliothèque, longue de plus de cent formes. */}
        <section aria-label={t('whiteboard.insert.templates')}>
          <h4 className="panel-heading">{t('whiteboard.insert.templates')}</h4>
          {BOARD_TEMPLATES.map((id) => {
            const Icon = TEMPLATE_ICONS[id];
            return item(
              id,
              <Icon size={16} />,
              t(`templates.catalog.${id}.name`),
              t(`whiteboard.insert.templateHints.${id}`),
              () => board.insert({ template: id }),
            );
          })}
        </section>
      </nav>
      <section aria-label={t('whiteboard.insert.library')}>
        <h4 className="panel-heading">{t('whiteboard.insert.library')}</h4>
        {/* Rien à la place pendant le chargement : la section se remplit, le panneau ne saute pas. */}
        <Suspense fallback={null}>
          <ShapeLibrary />
        </Suspense>
      </section>
    </div>
  );
}

/**
 * Panneau « Insérer » (#316), façon Craft : les blocs du menu « / », par groupes. Un clic ou
 * Entrée insère au curseur (dans une nouvelle ligne : le bloc courant n'est pas transformé) ; on
 * peut aussi glisser un élément entre deux blocs de la page. Flèches haut et bas pour parcourir.
 * « Tableau » ouvre une grille pour choisir sa taille. Devant un tableau blanc, il propose ce qui
 * se pose sur un tableau (`BoardInsertPanel`).
 */
export function InsertPanel() {
  const currentId = useWorkspace((s) => s.currentId);
  const boardId = useActiveBoard((s) => s.pageId);
  if (boardId && boardId === currentId) return <BoardInsertPanel />;
  return <DocumentInsertPanel />;
}

function DocumentInsertPanel() {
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
      <nav
        className="insert-groups"
        aria-label={t('panels.insert.title')}
        onKeyDown={moveBetweenItems}
      >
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
