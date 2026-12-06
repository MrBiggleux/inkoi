// Transformations d'un bloc par sa poignée (menu « Transformer »). Hors de `BlockHandle.tsx`, qui
// n'exporte que des composants (rechargement à chaud), et pour que les essais jouent le vrai geste.
import type { Editor } from '@tiptap/core';
import { insertToggle } from './blocks';
import { listToToggles } from './listToggle';
import { setList, wrapBlockAt, type SlashId } from './slashCommands';

export interface Transform {
  /** Commande « / » correspondante, dont le titre sert de libellé. */
  id: SlashId;
  icon: string;
  /** `pos` : le bloc de la poignée (le curseur a déjà été posé dans son texte). */
  run: (editor: Editor, pos: number) => void;
}

export const TRANSFORMS: Transform[] = [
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
export const NESTED_TRANSFORMS: Transform[] = [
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
