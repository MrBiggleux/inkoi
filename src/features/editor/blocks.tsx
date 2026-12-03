import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { Table, TableKit } from '@tiptap/extension-table';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  ChevronLeft,
  Columns3,
  Heading,
  Palette,
  Rows3,
  SmilePlus,
  Trash2,
} from 'lucide-react';
import { Popover, useAnchor } from '@/components/Popover';
import { IconPicker } from '@/features/icons/IconPicker';
import { t, useT } from '@/i18n';
import { withBlockLook } from './blockLook';
import {
  CALLOUT_LOOKS,
  CALLOUT_PRESETS,
  DEFAULT_CALLOUT_EMOJI,
  calloutIcon,
  calloutLook,
  presetOf,
} from './callouts';
import { toneLabel } from './colorLabels';
import { columnCountPlugin } from './columnCount';
import { setToggleNode, showTaskProgress, toggleNode } from './taskProgress';
import './blocks.css';

// --- Blocs dépliants et titres dépliants ------------------------------------------------------

export type HeadingLevel = 1 | 2 | 3;

/**
 * Bloc dépliant (`details`). Un attribut `heading` (1 à 3) en fait un « titre dépliant » :
 * le résumé prend alors le style du titre correspondant.
 */
export const Toggle = Details.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      heading: {
        default: null,
        parseHTML: (el) => Number(el.getAttribute('data-heading')) || null,
        renderHTML: (attrs) => (attrs.heading ? { 'data-heading': attrs.heading } : {}),
      },
    };
  },
  // La vue de Tiptap ne redessine son bouton que si le bloc s'ouvre ou se ferme : l'avancement
  // des tâches, lui, change avec le contenu, et se relit donc à chaque mise à jour du bloc.
  // Elle le redessine aussi avec le nœud de sa création quand le bloc s'ouvre ou se ferme sans
  // transaction (lecture seule, ouverture différée d'un bloc créé ouvert) : le nœud courant est
  // donc déclaré ici, à la création et à chaque mise à jour, et `renderToggleButton` s'y fie.
  addNodeView() {
    const parent = this.parent?.();
    if (!parent) return null;
    const base = withBlockLook(parent);
    return (props) => {
      const view = base(props);
      const toggle = view.dom.firstElementChild;
      const update = view.update?.bind(view);
      if (!(toggle instanceof HTMLElement) || !update) return view;
      setToggleNode(toggle, props.node);
      view.update = (node, decorations, innerDecorations) => {
        // Avant la mise à jour de Tiptap, qui peut redessiner le bouton.
        if (node.type === props.node.type) setToggleNode(toggle, node);
        const kept = update(node, decorations, innerDecorations);
        if (kept) showTaskProgress(toggle);
        return kept;
      };
      return view;
    };
  },
}).configure({
  persist: true,
  // Appelé à la création du bloc et quand il s'ouvre ou se ferme : on en profite pour refléter le
  // niveau de titre et poser l'avancement de ses tâches.
  renderToggleButton: ({ element, isOpen, node: given }) => {
    element.setAttribute(
      'aria-label',
      t(isOpen ? 'editor.blocks.collapse' : 'editor.blocks.expand'),
    );
    element.setAttribute('aria-expanded', String(isOpen));
    // `given` est le nœud de la création de la vue quand aucune transaction n'accompagne
    // l'ouverture : le nœud courant est celui que la vue a déclaré.
    const node = toggleNode(element, given);
    const heading = node.attrs.heading as HeadingLevel | null;
    if (heading) element.parentElement?.setAttribute('data-heading', String(heading));
    else element.parentElement?.removeAttribute('data-heading');
    // Avancement des cases du contenu, à droite du titre (bloc ouvert ou fermé).
    showTaskProgress(element, node);
  },
});

export const toggleExtensions = [Toggle, DetailsSummary, DetailsContent];

/** Transforme le bloc du curseur en bloc dépliant (ou titre dépliant), son texte devenant le résumé. */
export function insertToggle(editor: Editor, heading: HeadingLevel | null = null) {
  const { $from } = editor.state.selection;
  const text = $from.parent.textContent;
  const range = { from: $from.before(), to: $from.after() };
  editor
    .chain()
    .focus()
    .insertContentAt(range, {
      type: 'details',
      attrs: { heading, open: true },
      content: [
        { type: 'detailsSummary', content: text ? [{ type: 'text', text }] : [] },
        { type: 'detailsContent', content: [{ type: 'paragraph' }] },
      ],
    })
    // Curseur dans le résumé, prêt à écrire le titre.
    .setTextSelection(range.from + 2 + text.length)
    .run();
}

// --- Encadrés -----------------------------------------------------------------------------------

export const CALLOUT_TONES = [
  'gray',
  'blue',
  'green',
  'yellow',
  'orange',
  'red',
  'purple',
  'pink',
] as const;
export type CalloutTone = (typeof CALLOUT_TONES)[number];
const CALLOUT_EMOJIS = [
  '💡',
  '📌',
  '⚠️',
  '✅',
  '❗',
  'ℹ️',
  '🔥',
  '📝',
  '🎯',
  '💬',
  '🚧',
  '❓',
  '⭐',
  '🧪',
  '📎',
  '🗓️',
];

/**
 * Icône montrée dans le bouton d'un encadré : un emoji, une image (icône personnelle, icône importée
 * de Notion) ou, pour une valeur que l'éditeur ne sait pas montrer (`unknown`, image introuvable),
 * l'icône par défaut. La valeur enregistrée n'est jamais touchée.
 */
function CalloutIconView({ value }: { value: unknown }) {
  const icon = calloutIcon(value);
  const [broken, setBroken] = useState<string | null>(null);
  if (icon.kind === 'none') return <Palette size={14} aria-hidden />;
  if (icon.kind === 'text') return <>{icon.text}</>;
  if (icon.kind === 'image' && broken !== icon.src)
    return (
      <img
        className="callout-icon-image"
        src={icon.src}
        alt=""
        draggable={false}
        onError={() => setBroken(icon.src)}
      />
    );
  return <>{DEFAULT_CALLOUT_EMOJI}</>;
}

function CalloutView({ node, updateAttributes }: NodeViewProps) {
  const t = useT();
  const picker = useAnchor();
  // Le menu a deux vues : ses réglages, et toutes les icônes (le sélecteur des pages).
  const [allIcons, setAllIcons] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const allIconsRef = useRef<HTMLDivElement>(null);
  // Le bouton « Toutes les icônes » disparaît avec la vue : le focus va au sélecteur (son champ
  // de recherche le prend de lui-même ; ouvert sur les icônes personnelles, son onglet affiché),
  // jamais à <body>.
  useEffect(() => {
    if (!allIcons) return;
    const frame = requestAnimationFrame(() => {
      const box = allIconsRef.current;
      if (!box || box.contains(document.activeElement)) return;
      // L'onglet affiché d'abord (un seul sélecteur en donnerait le premier du document).
      const tab = box.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      (tab ?? box.querySelector<HTMLElement>('button'))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [allIcons]);
  const tone = node.attrs.color as CalloutTone;
  const emoji = typeof node.attrs.emoji === 'string' ? node.attrs.emoji : '';
  const hasIcon = calloutIcon(node.attrs.emoji).kind !== 'none';
  const look = calloutLook(node.attrs.look);
  const preset = presetOf(node.attrs);
  const close = () => {
    picker.close();
    setAllIcons(false);
  };
  const back = () => {
    setAllIcons(false);
    // Astuce React : le bouton revient au rendu suivant ; on attend qu'il soit dans le document.
    requestAnimationFrame(() => more.current?.focus());
  };
  return (
    <NodeViewWrapper className="callout" data-color={tone} data-look={look}>
      <button
        className={hasIcon ? 'callout-emoji' : 'callout-emoji empty'}
        contentEditable={false}
        onClick={(event) => {
          setAllIcons(false);
          picker.toggle(event);
        }}
        title={t('editor.blocks.calloutPicker')}
        aria-label={t('editor.blocks.calloutPicker')}
      >
        <CalloutIconView value={node.attrs.emoji} />
      </button>
      <Popover
        anchor={picker.anchor}
        onClose={close}
        className={allIcons ? 'callout-picker all-icons' : 'callout-picker'}
      >
        {allIcons ? (
          <>
            <button className="btn small ghost callout-back" onClick={back}>
              <ChevronLeft size={14} aria-hidden /> {t('editor.blocks.callout.back')}
            </button>
            <div ref={allIconsRef} className="callout-all-icons">
              <IconPicker
                current={emoji || null}
                label={t('editor.blocks.callout.icon')}
                removeLabel={t('editor.blocks.callout.noIcon')}
                onPick={(icon) => {
                  updateAttributes({ emoji: icon ?? '' });
                  close();
                }}
              />
            </div>
          </>
        ) : (
          <>
            <p className="callout-picker-title">{t('editor.blocks.callout.presets')}</p>
            <div className="callout-presets">
              {CALLOUT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  data-color={p.color}
                  aria-pressed={preset === p.id}
                  onClick={() => updateAttributes({ emoji: p.emoji, color: p.color })}
                >
                  <span aria-hidden>{p.emoji}</span> {t(`editor.blocks.callout.names.${p.id}`)}
                </button>
              ))}
            </div>
            <p className="callout-picker-title">{t('editor.blocks.callout.look')}</p>
            <div className="callout-looks">
              {CALLOUT_LOOKS.map((l) => (
                <button
                  key={l}
                  data-look={l}
                  data-color={tone}
                  aria-pressed={look === l}
                  title={t(`editor.blocks.callout.looks.${l}`)}
                  aria-label={t(`editor.blocks.callout.looks.${l}`)}
                  onClick={() => updateAttributes({ look: l === 'filled' ? null : l })}
                >
                  <span className="callout-look-sample" aria-hidden />
                </button>
              ))}
            </div>
            <p className="callout-picker-title">{t('editor.blocks.callout.icon')}</p>
            <div className="callout-emojis">
              {CALLOUT_EMOJIS.map((e) => (
                <button
                  key={e}
                  onClick={() => updateAttributes({ emoji: e })}
                  aria-pressed={e === emoji}
                  className={e === emoji ? 'active' : ''}
                >
                  {e}
                </button>
              ))}
            </div>
            <div className="callout-icon-actions">
              <button
                className="callout-no-icon"
                aria-pressed={!hasIcon}
                onClick={() => updateAttributes({ emoji: '' })}
              >
                {t('editor.blocks.callout.noIcon')}
              </button>
              <button
                ref={more}
                className="callout-no-icon callout-more"
                onClick={() => setAllIcons(true)}
              >
                <SmilePlus size={14} aria-hidden /> {t('editor.blocks.callout.allIcons')}
              </button>
            </div>
            <p className="callout-picker-title">{t('editor.blocks.callout.color')}</p>
            <div className="callout-tones">
              {CALLOUT_TONES.map((c) => (
                <button
                  key={c}
                  data-color={c}
                  title={toneLabel(c)}
                  aria-label={t('editor.colors.toneNamed', { color: toneLabel(c) })}
                  aria-pressed={c === tone}
                  className={c === tone ? 'active' : ''}
                  onClick={() => updateAttributes({ color: c })}
                />
              ))}
            </div>
          </>
        )}
      </Popover>
      <NodeViewContent className="callout-content" />
    </NodeViewWrapper>
  );
}

/** Encadré : une icône (ou aucune), une couleur, un style et du contenu libre (paragraphes, listes…). */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      // Un emoji, une icône image ou rien (`calloutIcon`, `callouts.ts`).
      emoji: {
        default: DEFAULT_CALLOUT_EMOJI,
        parseHTML: (el) => el.getAttribute('data-emoji') ?? DEFAULT_CALLOUT_EMOJI,
      },
      color: { default: 'blue', parseHTML: (el) => el.getAttribute('data-color') ?? 'blue' },
      // Style (`callouts.ts`) : absent, « fond et cadre ».
      look: {
        default: null,
        parseHTML: (el) => {
          const look = calloutLook(el.getAttribute('data-look'));
          return look === 'filled' ? null : look;
        },
        // Écrit en `data-look` par `renderHTML` du nœud.
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-callout': '',
        'data-emoji': node.attrs.emoji,
        'data-color': node.attrs.color,
        'data-look': calloutLook(node.attrs.look),
      }),
      0,
    ];
  },

  addNodeView() {
    return withBlockLook(ReactNodeViewRenderer(CalloutView));
  },
});

// --- Colonnes -----------------------------------------------------------------------------------

const MIN_COLUMN = 0.12;

/** Largeurs relatives normalisées (somme = 1) ; parts égales si absentes ou incohérentes. */
export function columnWidths(widths: unknown, count: number): number[] {
  const valid =
    Array.isArray(widths) &&
    widths.length === count &&
    widths.every((w) => typeof w === 'number' && w > 0);
  const raw = valid ? (widths as number[]) : Array(count).fill(1);
  const total = raw.reduce((sum, w) => sum + w, 0);
  return raw.map((w) => w / total);
}

/** Déplace la frontière entre les colonnes `index` et `index + 1`, chacune gardant une largeur minimale. */
export function resizeColumns(widths: number[], index: number, delta: number): number[] {
  const next = [...widths];
  const pair = next[index] + next[index + 1];
  const left = Math.min(pair - MIN_COLUMN, Math.max(MIN_COLUMN, next[index] + delta));
  next[index] = left;
  next[index + 1] = pair - left;
  return next;
}

export const Column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-column]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-column': '' }),
    0,
  ],
});

/**
 * Colonnes (le menu « / » en insère 2 à 4, les pages importées de Notion en portent jusqu'à 6),
 * redimensionnables en faisant glisser leur séparation. Le schéma en accepte autant qu'il y en a,
 * pour un contenu reçu d'un autre appareil ; une modification faite ici en garde de deux à six
 * (`columnCount.ts`).
 */
export const Columns = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column+',
  defining: true,

  addAttributes() {
    return {
      widths: {
        default: null,
        parseHTML: (el) => {
          try {
            return JSON.parse(el.getAttribute('data-widths') ?? 'null');
          } catch {
            return null;
          }
        },
        renderHTML: (attrs) =>
          attrs.widths ? { 'data-widths': JSON.stringify(attrs.widths) } : {},
      },
    };
  },

  parseHTML: () => [{ tag: 'div[data-columns]' }],

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-columns': '' }), 0];
  },

  addProseMirrorPlugins() {
    return [columnCountPlugin()];
  },

  addNodeView() {
    // Vue DOM simple : la grille porte le contenu, les poignées sont à côté (hors du contenu éditable).
    return ({ node, getPos, editor }) => {
      let current: PMNode = node;
      const dom = document.createElement('div');
      dom.className = 'columns-block';
      const grid = document.createElement('div');
      grid.className = 'columns-grid';
      dom.append(grid);
      let handles: HTMLElement[] = [];

      const layout = (widths: number[]) => {
        grid.style.gridTemplateColumns = widths.map((w) => `minmax(0, ${w}fr)`).join(' ');
        let offset = 0;
        handles.forEach((handle, i) => {
          offset += widths[i];
          handle.style.left = `${offset * 100}%`;
        });
      };

      const render = () => {
        handles.forEach((h) => h.remove());
        const widths = columnWidths(current.attrs.widths, current.childCount);
        handles = widths.slice(0, -1).map((_, index) => {
          const handle = document.createElement('div');
          handle.className = 'columns-resizer';
          handle.contentEditable = 'false';
          handle.title = t('editor.blocks.resizeColumns');
          handle.addEventListener('pointerdown', (event) => {
            event.preventDefault();
            handle.setPointerCapture(event.pointerId);
            const start = event.clientX;
            const startWidths = columnWidths(current.attrs.widths, current.childCount);
            let latest = startWidths;
            dom.classList.add('resizing');
            const move = (e: PointerEvent) => {
              latest = resizeColumns(startWidths, index, (e.clientX - start) / grid.clientWidth);
              layout(latest);
            };
            const up = () => {
              handle.removeEventListener('pointermove', move);
              dom.classList.remove('resizing');
              const pos = getPos();
              if (typeof pos === 'number') {
                editor.view.dispatch(
                  editor.state.tr.setNodeMarkup(pos, undefined, {
                    ...current.attrs,
                    widths: latest.map((w) => Math.round(w * 1000) / 1000),
                  }),
                );
              }
            };
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', up, { once: true });
          });
          handle.addEventListener('dblclick', () => {
            const pos = getPos();
            if (typeof pos === 'number')
              editor.view.dispatch(
                editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, widths: null }),
              );
          });
          dom.append(handle);
          return handle;
        });
        layout(widths);
      };
      render();

      return {
        dom,
        contentDOM: grid,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          current = updated;
          render();
          return true;
        },
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' && !grid.contains(mutation.target),
      };
    };
  },
});

/** Remplace le bloc du curseur par `count` colonnes ; son contenu va dans la première. */
export function insertColumns(editor: Editor, count: 2 | 3 | 4) {
  const { $from } = editor.state.selection;
  const current = $from.parent;
  const first = current.content.size ? current.toJSON() : { type: 'paragraph' };
  const range = { from: $from.before(), to: $from.after() };
  editor
    .chain()
    .focus()
    .insertContentAt(range, {
      type: 'columns',
      content: Array.from({ length: count }, (_, i) => ({
        type: 'column',
        content: [i === 0 ? first : { type: 'paragraph' }],
      })),
    })
    .setTextSelection(range.from + 3)
    .run();
}

/** Sort le contenu des colonnes, l'une après l'autre, à la place du bloc. */
export function unwrapColumns(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== 'columns') return;
  const content: ReturnType<PMNode['toJSON']>[] = [];
  node.forEach((column) => column.forEach((block) => void content.push(block.toJSON())));
  editor
    .chain()
    .focus()
    .insertContentAt({ from: pos, to: pos + node.nodeSize }, content)
    .run();
}

// --- Tableaux -----------------------------------------------------------------------------------

/** Tableau dont la décoration est sur son enveloppe (`.tableWrapper`), pas sur le `<table>`. */
const DecoratedTable = Table.extend({
  addNodeView() {
    const parent = this.parent?.();
    return parent ? withBlockLook(parent) : null;
  },
});

export const tableExtensions = [
  DecoratedTable.configure({ resizable: true, allowTableNodeSelection: true }),
  TableKit.configure({ table: false }),
];

/** Insère un tableau 3 × 3 avec une ligne d'en-tête. */
/** Tableau de `rows` × `cols` (3 × 3 par défaut), avec une ligne d'en-tête. */
export const insertTable = (editor: Editor, rows = 3, cols = 3) =>
  editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();

/** Barre d'outils du tableau, au-dessus de celui-ci quand le curseur y est. */
export function TableMenu({ editor }: { editor: Editor }) {
  const t = useT();
  const actions = [
    {
      icon: ArrowUpToLine,
      title: t('editor.blocks.table.rowAbove'),
      run: () => editor.chain().focus().addRowBefore().run(),
    },
    {
      icon: ArrowDownToLine,
      title: t('editor.blocks.table.rowBelow'),
      run: () => editor.chain().focus().addRowAfter().run(),
    },
    {
      icon: ArrowLeftToLine,
      title: t('editor.blocks.table.columnLeft'),
      run: () => editor.chain().focus().addColumnBefore().run(),
    },
    {
      icon: ArrowRightToLine,
      title: t('editor.blocks.table.columnRight'),
      run: () => editor.chain().focus().addColumnAfter().run(),
    },
    {
      icon: Heading,
      title: t('editor.blocks.table.headerRow'),
      run: () => editor.chain().focus().toggleHeaderRow().run(),
    },
    {
      icon: Rows3,
      title: t('editor.blocks.table.deleteRow'),
      run: () => editor.chain().focus().deleteRow().run(),
      danger: true,
    },
    {
      icon: Columns3,
      title: t('editor.blocks.table.deleteColumn'),
      run: () => editor.chain().focus().deleteColumn().run(),
      danger: true,
    },
    {
      icon: Trash2,
      title: t('editor.blocks.table.deleteTable'),
      run: () => editor.chain().focus().deleteTable().run(),
      danger: true,
    },
  ];
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableMenu"
      className="bubble-menu table-menu"
      shouldShow={({ editor }) => editor.isEditable && editor.isActive('table')}
      options={{ placement: 'top', offset: 8 }}
      getReferencedVirtualElement={() => {
        // Ancrée au tableau entier plutôt qu'à la cellule : la barre ne saute pas d'une case à l'autre.
        const { node } = editor.view.domAtPos(editor.state.selection.from);
        const element = node instanceof Element ? node : node.parentElement;
        const table = element?.closest('.tableWrapper, table');
        return table ? { getBoundingClientRect: () => table.getBoundingClientRect() } : null;
      }}
    >
      {actions.map(({ icon: Icon, title, run, danger }) => (
        <button
          key={title}
          title={title}
          aria-label={title}
          className={danger ? 'danger' : ''}
          onClick={run}
        >
          <Icon size={15} />
        </button>
      ))}
    </BubbleMenu>
  );
}
