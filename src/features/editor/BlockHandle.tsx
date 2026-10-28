import { Extension, type Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  Copy,
  GripVertical,
  Hash,
  Palette,
  Plus,
  Repeat2,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Popover } from '@/components/Popover';
import { isMac } from '@/lib/platform';
import { beginBlockDrag, blockAt, ITEM_TYPES, type BlockTarget } from './blockDrag';
import {
  CALLOUT_TONES,
  insertToggle,
  TONE_LABELS,
  unwrapColumns,
  type CalloutTone,
} from './blocks';
import { interpretMarkdown, looksLikeMarkdown } from './markdown';

// --- Couleur de fond d'un bloc ------------------------------------------------------------------

const COLORABLE = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'details',
  'codeBlock',
];

/** Fond coloré d'un bloc (paragraphe, titre, liste…), comme le « Color » de Notion. */
export const BlockColor = Extension.create({
  name: 'blockColor',
  addGlobalAttributes() {
    return [
      {
        types: COLORABLE,
        attributes: {
          background: {
            default: null,
            parseHTML: (el) => el.getAttribute('data-bg'),
            renderHTML: (attrs) => (attrs.background ? { 'data-bg': attrs.background } : {}),
          },
        },
      },
    ];
  },
});

// --- Transformations ----------------------------------------------------------------------------

interface Transform {
  label: string;
  icon: string;
  run: (editor: Editor) => void;
}

const TRANSFORMS: Transform[] = [
  { label: 'Texte', icon: '¶', run: (e) => e.chain().focus().clearNodes().run() },
  {
    label: 'Titre 1',
    icon: 'H1',
    run: (e) => e.chain().focus().clearNodes().setHeading({ level: 1 }).run(),
  },
  {
    label: 'Titre 2',
    icon: 'H2',
    run: (e) => e.chain().focus().clearNodes().setHeading({ level: 2 }).run(),
  },
  {
    label: 'Titre 3',
    icon: 'H3',
    run: (e) => e.chain().focus().clearNodes().setHeading({ level: 3 }).run(),
  },
  {
    label: 'Liste à puces',
    icon: '•',
    run: (e) => e.chain().focus().clearNodes().toggleBulletList().run(),
  },
  {
    label: 'Liste numérotée',
    icon: '1.',
    run: (e) => e.chain().focus().clearNodes().toggleOrderedList().run(),
  },
  { label: 'Tâches', icon: '☑', run: (e) => e.chain().focus().clearNodes().toggleTaskList().run() },
  {
    label: 'Citation',
    icon: '❝',
    run: (e) => e.chain().focus().clearNodes().toggleBlockquote().run(),
  },
  {
    label: 'Code',
    icon: '</>',
    run: (e) => e.chain().focus().clearNodes().toggleCodeBlock().run(),
  },
  {
    label: 'Encadré',
    icon: '💡',
    run: (e) => e.chain().focus().clearNodes().wrapIn('callout').run(),
  },
  {
    label: 'Bloc dépliant',
    icon: '▸',
    run: (e) => (e.chain().focus().clearNodes().run(), insertToggle(e)),
  },
];

/** Blocs dont le texte peut changer de forme (paragraphe, titre, liste, citation…). */
const TRANSFORMABLE = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'codeBlock',
]);

const TEXT_COLORS: { label: string; value: string | null }[] = [
  { label: 'Par défaut', value: null },
  { label: 'Gris', value: '#8a8f98' },
  { label: 'Brun', value: '#a27b5c' },
  { label: 'Orange', value: '#e8833a' },
  { label: 'Jaune', value: '#d4a72c' },
  { label: 'Vert', value: '#3fa66b' },
  { label: 'Bleu', value: '#3b82f6' },
  { label: 'Violet', value: '#8b5cf6' },
  { label: 'Rose', value: '#db4b9a' },
  { label: 'Rouge', value: '#e5534b' },
];

type Target = BlockTarget;

/** Largeur de la poignée (« + » et « ⋮⋮ ») et espace avant le bloc. */
const HANDLE_WIDTH = 46;

/**
 * Poignée à gauche de chaque bloc : « + » pour insérer un bloc en dessous, « ⋮⋮ » pour le
 * déplacer en le faisant glisser ou ouvrir ses actions (transformer, couleur, dupliquer…).
 */
export function BlockHandle({ editor }: { editor: Editor }) {
  const [target, setTarget] = useState<Target | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number | null }>({ top: 0, left: null });
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [panel, setPanel] = useState<'main' | 'transform' | 'color'>('main');
  const root = useRef<HTMLDivElement>(null);
  const targetRef = useRef<Target | null>(null);
  targetRef.current = target;
  // Vrai juste après un glisser : le clic qui le termine n'ouvre pas le menu.
  const dragged = useRef(false);

  useEffect(() => {
    if (editor.isDestroyed) return;
    // La zone de suivi englobe la marge gauche, où se trouve la poignée.
    const area = root.current?.parentElement;
    if (!area) return;
    const onMove = (event: MouseEvent) => {
      if (menu || !editor.isEditable || editor.isDestroyed || !editor.isInitialized) return;
      if ((event.target as HTMLElement).closest('.block-handle')) return;
      // En allant vers la poignée (à gauche du bloc, à sa hauteur), on garde le bloc visé.
      const current = targetRef.current;
      if (current?.dom.isConnected) {
        const r = current.dom.getBoundingClientRect();
        if (event.clientX < r.left && event.clientY >= r.top && event.clientY <= r.bottom) return;
      }
      const found = blockAt(editor.view, event.clientX, event.clientY);
      if (!found) return;
      setTarget(found);
      const areaBox = area.getBoundingClientRect();
      const box = found.dom.getBoundingClientRect();
      // Aligné sur la première ligne du bloc (les titres sont plus hauts).
      const style = getComputedStyle(found.dom);
      const line = Math.min(parseFloat(style.lineHeight) || 24, found.dom.offsetHeight);
      const top = box.top - areaBox.top + parseFloat(style.paddingTop || '0') + line / 2;
      // Bloc imbriqué (élément de liste, colonne) : poignée juste à sa gauche, puce comprise.
      const nested = editor.state.doc.resolve(found.pos).depth > 0;
      const marker = ITEM_TYPES.has(found.node.type.name)
        ? parseFloat(getComputedStyle(found.dom.parentElement!).paddingLeft || '0')
        : 0;
      setPlace({ top, left: nested ? box.left - marker - areaBox.left - HANDLE_WIDTH : null });
    };
    const onLeave = () => !menu && setTarget(null);
    area.addEventListener('mousemove', onMove);
    area.addEventListener('mouseleave', onLeave);
    return () => {
      area.removeEventListener('mousemove', onMove);
      area.removeEventListener('mouseleave', onLeave);
    };
  }, [editor, menu]);

  if (!target) return <div ref={root} className="block-handle-anchor" />;

  /** Position actuelle du bloc (le document a pu changer depuis le survol). */
  const current = (): Target | null => {
    const node = editor.state.doc.nodeAt(target.pos);
    return node ? { ...target, node } : null;
  };

  const selectText = () => {
    const t = current();
    if (!t) return;
    const inside = Math.min(t.pos + 1, editor.state.doc.content.size);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(inside))),
    );
  };

  const close = () => {
    setMenu(null);
    setPanel('main');
  };

  const addBelow = () => {
    const t = current();
    if (!t) return;
    const after = t.pos + t.node.nodeSize;
    const slash = { type: 'paragraph', content: [{ type: 'text', text: '/' }] };
    // Ligne vide sous le bloc (nouvel élément dans une liste), avec « / » pour choisir le type de bloc.
    if (ITEM_TYPES.has(t.node.type.name)) {
      editor
        .chain()
        .insertContentAt(after, { type: t.node.type.name, content: [slash] })
        .setTextSelection(after + 3)
        .focus()
        .run();
    } else {
      editor
        .chain()
        .insertContentAt(after, slash)
        .setTextSelection(after + 2)
        .focus()
        .run();
    }
  };

  // Un appui suivi d'un déplacement glisse le bloc ; un simple clic ouvre ses actions.
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const t = current();
    if (!t || event.button !== 0) return;
    event.preventDefault();
    dragged.current = false;
    beginBlockDrag(editor.view, t, event.nativeEvent, (moved) => {
      dragged.current = moved;
      if (moved) setTarget(null);
    });
  };

  const move = (direction: -1 | 1) => {
    const t = current();
    if (!t) return;
    // Parmi ses voisins : blocs de la page, éléments de la même liste, blocs de la même colonne.
    const $pos = editor.state.doc.resolve(t.pos);
    const sibling = $pos.parent.maybeChild($pos.index() + direction);
    if (!sibling) return;
    const tr = editor.state.tr.delete(t.pos, t.pos + t.node.nodeSize);
    const insertAt = direction === -1 ? t.pos - sibling.nodeSize : t.pos + sibling.nodeSize;
    tr.insert(insertAt, t.node);
    editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, insertAt)).scrollIntoView());
    setTarget({ ...t, pos: insertAt });
  };

  const duplicate = () => {
    const t = current();
    if (t)
      editor
        .chain()
        .focus()
        .insertContentAt(t.pos + t.node.nodeSize, t.node.toJSON())
        .run();
    close();
  };

  const remove = () => {
    const t = current();
    if (t)
      editor
        .chain()
        .focus()
        .deleteRange({ from: t.pos, to: t.pos + t.node.nodeSize })
        .run();
    close();
    setTarget(null);
  };

  const setTextColor = (color: string | null) => {
    const t = current();
    if (!t) return;
    const range = { from: t.pos + 1, to: t.pos + t.node.nodeSize - 1 };
    const chain = editor.chain().focus().setTextSelection(range);
    (color ? chain.setColor(color) : chain.unsetColor()).run();
  };

  const setBackground = (tone: CalloutTone | null) => {
    const t = current();
    if (!t || !COLORABLE.includes(t.node.type.name)) return;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(t.pos, undefined, { ...t.node.attrs, background: tone }),
    );
  };

  const node = current()?.node ?? target.node;
  const transformable = TRANSFORMABLE.has(node.type.name);

  return (
    <div ref={root} className="block-handle-anchor">
      <div
        className="block-handle"
        style={{ top: place.top, left: place.left ?? undefined }}
        contentEditable={false}
      >
        <button
          className="block-handle-btn"
          title="Ajouter un bloc en dessous"
          aria-label="Ajouter un bloc en dessous"
          onClick={addBelow}
        >
          <Plus size={15} />
        </button>

        <div
          role="button"
          tabIndex={0}
          className="block-handle-btn grip"
          title={`Glisser pour déplacer (${isMac ? '⌥' : 'Ctrl'} : copier) · clic : actions du bloc`}
          aria-label="Actions du bloc"
          onPointerDown={onPointerDown}
          onClick={(e) => {
            // Fin d'un glisser : pas de menu.
            if (dragged.current) {
              dragged.current = false;
              return;
            }
            setMenu(menu ? null : e.currentTarget);
          }}
          onKeyDown={(e) =>
            (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setMenu(e.currentTarget))
          }
        >
          <GripVertical size={15} />
        </div>
      </div>
      <Popover anchor={menu} onClose={close} placement="right-start" className="block-menu">
        {panel === 'main' && (
          <>
            {transformable && (
              <button className="menu-item" onClick={() => setPanel('transform')}>
                <Repeat2 size={15} /> Transformer en…
              </button>
            )}
            {(transformable || COLORABLE.includes(node.type.name)) && (
              <button className="menu-item" onClick={() => setPanel('color')}>
                <Palette size={15} /> Couleur…
              </button>
            )}
            {node.isTextblock && looksLikeMarkdown(node.textContent) && (
              <button
                className="menu-item"
                onClick={() => {
                  selectText();
                  interpretMarkdown(editor);
                  close();
                }}
              >
                <Hash size={15} /> Interpréter le Markdown
              </button>
            )}
            <button className="menu-item" onClick={duplicate}>
              <Copy size={15} /> Dupliquer
            </button>
            <button className="menu-item" onClick={() => move(-1)}>
              <ArrowUp size={15} /> Monter
            </button>
            <button className="menu-item" onClick={() => move(1)}>
              <ArrowDown size={15} /> Descendre
            </button>
            {node.type.name === 'columns' && (
              <button
                className="menu-item"
                onClick={() => {
                  unwrapColumns(editor, target.pos);
                  close();
                }}
              >
                <Columns2 size={15} /> Retirer les colonnes
              </button>
            )}
            <div className="menu-separator" />
            <button className="menu-item danger" onClick={remove}>
              <Trash2 size={15} /> Supprimer
            </button>
          </>
        )}
        {panel === 'transform' &&
          TRANSFORMS.map((t) => (
            <button
              key={t.label}
              className="menu-item"
              onClick={() => {
                selectText();
                t.run(editor);
                close();
              }}
            >
              <span className="block-menu-icon">{t.icon}</span> {t.label}
            </button>
          ))}
        {panel === 'color' && (
          <div className="block-colors">
            <p className="block-menu-label">Texte</p>
            <div className="block-color-grid">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.label}
                  title={c.label}
                  aria-label={`Texte ${c.label.toLowerCase()}`}
                  style={{ color: c.value ?? undefined }}
                  onClick={() => setTextColor(c.value)}
                >
                  A
                </button>
              ))}
            </div>
            {COLORABLE.includes(node.type.name) && (
              <>
                <p className="block-menu-label">Fond</p>
                <div className="block-color-grid">
                  <button title="Aucun" aria-label="Fond aucun" onClick={() => setBackground(null)}>
                    ∅
                  </button>
                  {CALLOUT_TONES.map((tone) => (
                    <button
                      key={tone}
                      className="bg-swatch"
                      data-bg={tone}
                      aria-label={`Fond ${TONE_LABELS[tone].toLowerCase()}`}
                      title={TONE_LABELS[tone]}
                      onClick={() => setBackground(tone)}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}
