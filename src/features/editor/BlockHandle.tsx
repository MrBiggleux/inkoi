import { Extension, type Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import {
  ArrowDown,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  Columns2,
  Copy,
  GripVertical,
  Hash,
  Palette,
  Plus,
  Repeat2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Popover } from '@/components/Popover';
import {
  beginBlockDrag,
  blockAt,
  ITEM_TYPES,
  removeBlock,
  shiftBlock,
  type BlockTarget,
} from './blockDrag';
import { useT } from '@/i18n';
import { CALLOUT_TONES, insertToggle, unwrapColumns, type CalloutTone } from './blocks';
import { textColorLabel, toneLabel, type TextColorId } from './colorLabels';
import { interpretMarkdown, looksLikeMarkdown } from './markdown';
import { setList, slashTitle, wrapBlockAt, type SlashId } from './slashCommands';
import { TEXT_COLORS } from '@/features/theme/contentColors';
import { shortcutText } from '@/lib/shortcuts';
import { useAiEnabled, useAiMenu } from '@/store/ai';
import { listToToggles } from './listToggle';
import { OWN_FIRST_LINE } from './nesting';
import { blockBackgroundHtml } from './paint';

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
            // Teinte nommée, couleur libre ou dégradé (`paint.ts`) ; toute autre valeur est ignorée.
            parseHTML: (el) =>
              blockBackgroundHtml(el.getAttribute('data-bg'), CALLOUT_TONES)['data-bg'] ?? null,
            renderHTML: (attrs) => blockBackgroundHtml(attrs.background, CALLOUT_TONES),
          },
        },
      },
    ];
  },
});

// --- Transformations ----------------------------------------------------------------------------

interface Transform {
  /** Commande « / » correspondante, dont le titre sert de libellé. */
  id: SlashId;
  icon: string;
  /** `pos` : le bloc de la poignée (le curseur a déjà été posé dans son texte). */
  run: (editor: Editor, pos: number) => void;
}

const TRANSFORMS: Transform[] = [
  { id: 'text', icon: '¶', run: (e) => e.chain().focus().clearNodes().run() },
  {
    id: 'heading1',
    icon: 'H1',
    run: (e) => e.chain().focus().clearNodes().setHeading({ level: 1 }).run(),
  },
  {
    id: 'heading2',
    icon: 'H2',
    run: (e) => e.chain().focus().clearNodes().setHeading({ level: 2 }).run(),
  },
  {
    id: 'heading3',
    icon: 'H3',
    run: (e) => e.chain().focus().clearNodes().setHeading({ level: 3 }).run(),
  },
  {
    id: 'bulletList',
    icon: '•',
    run: (e) => e.chain().focus().clearNodes().toggleBulletList().run(),
  },
  {
    id: 'orderedList',
    icon: '1.',
    run: (e) => e.chain().focus().clearNodes().toggleOrderedList().run(),
  },
  { id: 'taskList', icon: '☑', run: (e) => e.chain().focus().clearNodes().toggleTaskList().run() },
  {
    id: 'quote',
    icon: '❝',
    run: (e) => e.chain().focus().clearNodes().toggleBlockquote().run(),
  },
  {
    id: 'code',
    icon: '</>',
    run: (e) => e.chain().focus().clearNodes().toggleCodeBlock().run(),
  },
  {
    id: 'callout',
    icon: '💡',
    run: (e) => e.chain().focus().clearNodes().wrapIn('callout').run(),
  },
  {
    id: 'toggle',
    icon: '▸',
    // Liste : ses éléments à sous-éléments deviennent des blocs dépliants (listToggle.ts).
    run: (e) => listToToggles(e) || (e.chain().focus().clearNodes().run(), insertToggle(e)),
  },
];

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);

/**
 * Transformations d'un bloc imbriqué (dans un encadré, un bloc dépliant, une citation, un élément
 * de liste, une colonne, une cellule) : elles le changent là où il est. Celles du premier niveau
 * passent par `clearNodes`, qui sort le bloc de tous ses conteneurs.
 */
const here = (editor: Editor) => {
  const { from } = editor.state.selection;
  return { from, to: from };
};
/** Type du bloc de texte du curseur, sur place. */
const retype = (editor: Editor, type: string, attrs?: Record<string, unknown>) =>
  editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      const { $from } = state.selection;
      if (!$from.parent.isTextblock) return false;
      tr.setBlockType($from.before(), $from.after(), state.schema.nodes[type], attrs);
      return true;
    })
    .run();
const NESTED_TRANSFORMS: Transform[] = [
  { id: 'text', icon: '¶', run: (e) => retype(e, 'paragraph') },
  { id: 'heading1', icon: 'H1', run: (e) => retype(e, 'heading', { level: 1 }) },
  { id: 'heading2', icon: 'H2', run: (e) => retype(e, 'heading', { level: 2 }) },
  { id: 'heading3', icon: 'H3', run: (e) => retype(e, 'heading', { level: 3 }) },
  { id: 'bulletList', icon: '•', run: (e) => void setList(e, here(e), 'bulletList') },
  { id: 'orderedList', icon: '1.', run: (e) => void setList(e, here(e), 'orderedList') },
  { id: 'taskList', icon: '☑', run: (e) => void setList(e, here(e), 'taskList') },
  { id: 'quote', icon: '❝', run: (e, pos) => void wrapBlockAt(e, pos, 'blockquote') },
  { id: 'code', icon: '</>', run: (e) => retype(e, 'codeBlock') },
  // Une liste ou une citation est entourée entière, pas son premier élément.
  { id: 'callout', icon: '💡', run: (e, pos) => void wrapBlockAt(e, pos, 'callout') },
  { id: 'toggle', icon: '▸', run: (e) => listToToggles(e) || insertToggle(e) },
];
/** Ce qu'une liste ou une citation imbriquée peut devenir sans quitter son conteneur. */
const NESTED_WRAPPER_TRANSFORMS = new Set<SlashId>([
  'bulletList',
  'orderedList',
  'taskList',
  'callout',
  'toggle',
]);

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

/**
 * Couleurs du texte d'un bloc ; `id` : identifiant de `TEXT_COLORS`, `null` pour « Par défaut ».
 * Le nom visible se lit au rendu (langue courante), jamais au chargement du module.
 */
const BLOCK_COLORS: { id: TextColorId | null; value: string | null }[] = [
  { id: null, value: null },
  ...TEXT_COLORS.map((c) => ({ id: c.id, value: c.color })),
];

type Target = BlockTarget;

/** Largeur de la poignée (« + » et « ⋮⋮ ») et espace avant le bloc. */
const HANDLE_WIDTH = 46;

/**
 * Poignée à gauche de chaque bloc : « + » pour insérer un bloc en dessous, « ⋮⋮ » pour le
 * déplacer en le faisant glisser ou ouvrir ses actions (transformer, couleur, dupliquer…).
 */
export function BlockHandle({ editor }: { editor: Editor }) {
  const t = useT();
  const [target, setTarget] = useState<Target | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number | null }>({ top: 0, left: null });
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [panel, setPanel] = useState<'main' | 'transform' | 'color'>('main');
  const aiEnabled = useAiEnabled();
  const root = useRef<HTMLDivElement>(null);
  const targetRef = useRef<Target | null>(null);
  // Copie pour les écouteurs de l'éditeur, faite après le rendu (jamais pendant).
  useLayoutEffect(() => {
    targetRef.current = target;
  });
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
      const $found = editor.state.doc.resolve(found.pos);
      const nested = $found.depth > 0;
      const marker = ITEM_TYPES.has(found.node.type.name)
        ? parseFloat(getComputedStyle(found.dom.parentElement!).paddingLeft || '0')
        : 0;
      // Bloc d'un encadré ou d'une citation : la poignée reste hors du conteneur, à gauche de son
      // bord, pour ne pas couvrir l'icône de l'encadré.
      const holder = OWN_FIRST_LINE.has($found.parent.type.name)
        ? editor.view.nodeDOM($found.before())
        : null;
      const edge = holder instanceof HTMLElement ? holder.getBoundingClientRect().left : box.left;
      setPlace({ top, left: nested ? edge - marker - areaBox.left - HANDLE_WIDTH : null });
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

  /** Tout le texte du bloc sélectionné (une liste entière, pour « Bloc dépliant »). */
  const selectBlock = () => {
    const t = current();
    if (!t) return;
    const { doc } = editor.state;
    const from = Math.min(t.pos + 1, doc.content.size);
    const to = Math.min(t.pos + t.node.nodeSize - 1, doc.content.size);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.between(doc.resolve(from), doc.resolve(to))),
    );
  };

  const close = () => {
    setMenu(null);
    setPanel('main');
  };

  /**
   * Ligne vide sous le bloc, ou au-dessus (seul moyen d'écrire avant un premier bloc qui n'a pas de
   * texte : connecteur, objet enrichi, tableau…). Nouvel élément dans une liste, avec « / » pour
   * choisir le type de bloc.
   */
  const insertLine = (where: 'above' | 'below') => {
    const t = current();
    if (!t) return;
    const at = where === 'above' ? t.pos : t.pos + t.node.nodeSize;
    const slash = { type: 'paragraph', content: [{ type: 'text', text: '/' }] };
    const item = ITEM_TYPES.has(t.node.type.name);
    editor
      .chain()
      .insertContentAt(at, item ? { type: t.node.type.name, content: [slash] } : slash)
      .setTextSelection(at + (item ? 3 : 2))
      .focus()
      .run();
  };
  const addBelow = () => insertLine('below');
  const addAbove = () => {
    close();
    insertLine('above');
  };
  // Depuis le menu (#319) : le pendant d'« Insérer au-dessus ».
  const addBelowFromMenu = () => {
    close();
    insertLine('below');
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
    // Parmi ses voisins (blocs de la page, éléments de la même liste, blocs du même conteneur) ;
    // au bord d'un encadré, d'un bloc dépliant ou d'une citation, le bloc en sort.
    const { tr } = editor.state;
    const at = shiftBlock(tr, t.pos, direction);
    if (at === null) return;
    editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)).scrollIntoView());
    setTarget({ ...t, pos: at });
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
    // Le dernier bloc d'un conteneur laisse une ligne vide : le conteneur ne part pas avec lui.
    if (t)
      editor
        .chain()
        .focus()
        .command(({ tr }) => (removeBlock(tr, t.pos, t.pos + t.node.nodeSize), true))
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

  /** Sélectionne le texte du bloc et ouvre le menu IA de la barre de sélection (#104). */
  const askAi = () => {
    const t = current();
    close();
    if (!t) return;
    const { doc } = editor.state;
    const selection = TextSelection.between(
      doc.resolve(Math.min(t.pos + 1, doc.content.size)),
      doc.resolve(Math.max(t.pos + t.node.nodeSize - 1, t.pos + 1)),
    );
    editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
    editor.view.focus();
    // La barre de sélection s'affiche d'abord, puis son menu IA s'ouvre.
    setTimeout(() => useAiMenu.getState().open(), 60);
  };

  const node = current()?.node ?? target.node;
  // Élément de liste (Item 002 et ses sous-éléments) : seul « Bloc dépliant » a un sens.
  const listItem = node.type.name === 'listItem' || node.type.name === 'taskItem';
  const transformable = TRANSFORMABLE.has(node.type.name) || listItem;
  // Bloc imbriqué : transformé sur place, sans quitter son conteneur.
  const nestedBlock = !listItem && editor.state.doc.resolve(target.pos).depth > 0;
  const transforms = listItem
    ? TRANSFORMS.filter((item) => item.id === 'toggle')
    : !nestedBlock
      ? TRANSFORMS
      : node.isTextblock
        ? NESTED_TRANSFORMS
        : NESTED_TRANSFORMS.filter((item) => NESTED_WRAPPER_TRANSFORMS.has(item.id));

  return (
    <div ref={root} className="block-handle-anchor">
      <div
        className="block-handle"
        style={{ top: place.top, left: place.left ?? undefined }}
        contentEditable={false}
      >
        <button
          className="block-handle-btn"
          title={t('editor.blockMenu.addBelow')}
          aria-label={t('editor.blockMenu.addBelow')}
          // Alt + clic : au-dessus, comme dans Notion.
          onClick={(e) => (e.altKey ? insertLine('above') : addBelow())}
        >
          <Plus size={15} />
        </button>

        <div
          role="button"
          tabIndex={0}
          className="block-handle-btn grip"
          title={t('editor.blockMenu.grip', { keys: shortcutText('copyBlock', t) })}
          aria-label={t('editor.blockMenu.actions')}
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
                <Repeat2 size={15} /> {t('editor.blockMenu.transform')}
              </button>
            )}
            {(TRANSFORMABLE.has(node.type.name) || COLORABLE.includes(node.type.name)) && (
              <button className="menu-item" onClick={() => setPanel('color')}>
                <Palette size={15} /> {t('editor.blockMenu.color')}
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
                <Hash size={15} /> {t('editor.blockMenu.markdown')}
              </button>
            )}
            {aiEnabled && node.textContent.trim() && (
              <button className="menu-item" onClick={askAi}>
                <Sparkles size={15} /> {t('editor.blockMenu.askAi')}
              </button>
            )}
            <button className="menu-item" onClick={addAbove}>
              <BetweenHorizontalStart size={15} /> {t('editor.blockMenu.addAbove')}
            </button>
            <button className="menu-item" onClick={addBelowFromMenu}>
              <BetweenHorizontalEnd size={15} /> {t('editor.blockMenu.insertBelow')}
            </button>
            <button className="menu-item" onClick={duplicate}>
              <Copy size={15} /> {t('editor.blockMenu.duplicate')}
            </button>
            <button className="menu-item" onClick={() => move(-1)}>
              <ArrowUp size={15} /> {t('editor.blockMenu.moveUp')}
            </button>
            <button className="menu-item" onClick={() => move(1)}>
              <ArrowDown size={15} /> {t('editor.blockMenu.moveDown')}
            </button>
            {node.type.name === 'columns' && (
              <button
                className="menu-item"
                onClick={() => {
                  unwrapColumns(editor, target.pos);
                  close();
                }}
              >
                <Columns2 size={15} /> {t('editor.blockMenu.unwrapColumns')}
              </button>
            )}
            <div className="menu-separator" />
            <button className="menu-item danger" onClick={remove}>
              <Trash2 size={15} /> {t('editor.actions.delete')}
            </button>
          </>
        )}
        {panel === 'transform' &&
          transforms.map((item) => (
            <button
              key={item.id}
              className="menu-item"
              onClick={() => {
                if (item.id === 'toggle' && LIST_TYPES.has(node.type.name)) selectBlock();
                else selectText();
                item.run(editor, (current() ?? target).pos);
                close();
              }}
            >
              <span className="block-menu-icon">{item.icon}</span> {slashTitle(item.id)}
            </button>
          ))}
        {panel === 'color' && (
          <div className="block-colors">
            <p className="block-menu-label">{t('editor.blockMenu.text')}</p>
            <div className="block-color-grid">
              {BLOCK_COLORS.map((c) => {
                const label = c.id ? textColorLabel(c.id) : t('editor.colors.default');
                return (
                  <button
                    key={c.id ?? ''}
                    title={label}
                    aria-label={t('editor.colors.textNamed', { color: label.toLowerCase() })}
                    style={{ color: c.value ?? undefined }}
                    onClick={() => setTextColor(c.value)}
                  >
                    A
                  </button>
                );
              })}
            </div>
            {COLORABLE.includes(node.type.name) && (
              <>
                <p className="block-menu-label">{t('editor.blockMenu.background')}</p>
                <div className="block-color-grid">
                  <button
                    title={t('editor.colors.none')}
                    aria-label={t('editor.colors.backgroundNamed', {
                      color: t('editor.colors.none').toLowerCase(),
                    })}
                    onClick={() => setBackground(null)}
                  >
                    ∅
                  </button>
                  {CALLOUT_TONES.map((tone) => (
                    <button
                      key={tone}
                      className="bg-swatch"
                      data-bg={tone}
                      aria-label={t('editor.colors.backgroundNamed', {
                        color: toneLabel(tone).toLowerCase(),
                      })}
                      title={toneLabel(tone)}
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
