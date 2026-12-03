import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { FONT_STACKS, type FontStack } from '@/features/theme/tokens';
import { CALLOUT_TONES } from './blocks';
import { handledIndex, holdsBlocks, ITEM_TYPES } from './nesting';
import { blockBackgroundHtml, sendPaint } from './paint';
import type { UndoGroup } from './undoGroup';

/**
 * Format des blocs façon Craft (#317) : attributs portés par les blocs, réglés depuis le panneau
 * Format (et des raccourcis nommés pour l'alignement).
 *
 * - `variant` d'un paragraphe : `strong` (« Fort ») ou `caption` (« Légende ») ; les titres
 *   restent des `heading` (Titre, Sous-titre, En-tête) ;
 * - `align` (gauche, centre, droite, justifié), `indent` (0 à 4) et `font` d'un paragraphe ou
 *   d'un titre ;
 * - `decoration` d'un bloc, à toute profondeur : `focus` (barre verticale à gauche) ou `block`
 *   (fond teinté arrondi) ; des blocs voisins décorés pareil forment un seul ensemble.
 */
export const ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export type Align = (typeof ALIGNS)[number];
export const DECORATIONS = ['focus', 'block'] as const;
export type Decoration = (typeof DECORATIONS)[number];
export const PARAGRAPH_STYLES = ['strong', 'caption'] as const;
export type ParagraphStyle = (typeof PARAGRAPH_STYLES)[number];
export const MAX_INDENT = 4;

/** Styles de texte du panneau, dans l'ordre de Craft. */
export const TEXT_STYLES = ['title', 'subtitle', 'heading', 'strong', 'body', 'caption'] as const;
export type TextStyleId = (typeof TEXT_STYLES)[number];

const TEXT_BLOCKS = ['paragraph', 'heading'];
const DECORATED = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'details',
  'codeBlock',
  'callout',
  'image',
  'table',
  // Aperçu de lien : un bloc lien de Craft garde sa décoration à l'import (`markdown.rs`).
  'linkPreview',
];

const oneOf =
  <T extends string>(values: readonly T[]) =>
  (value: unknown): T | null =>
    (values as readonly unknown[]).includes(value) ? (value as T) : null;
const isAlign = oneOf(ALIGNS);
export const isDecoration = oneOf(DECORATIONS);
const isParagraphStyle = oneOf(PARAGRAPH_STYLES);
const isFont = (value: unknown): value is FontStack =>
  typeof value === 'string' && value in FONT_STACKS;
const indentOf = (value: unknown) =>
  Math.max(0, Math.min(MAX_INDENT, Math.round(Number(value) || 0)));

export const BlockFormat = Extension.create({
  name: 'blockFormat',
  addGlobalAttributes() {
    return [
      {
        types: TEXT_BLOCKS,
        attributes: {
          align: {
            default: null,
            parseHTML: (el) => isAlign(el.getAttribute('data-align')),
            renderHTML: (a) => (isAlign(a.align) ? { 'data-align': a.align } : {}),
          },
          indent: {
            default: null,
            parseHTML: (el) => indentOf(el.getAttribute('data-indent')) || null,
            renderHTML: (a) => (indentOf(a.indent) ? { 'data-indent': indentOf(a.indent) } : {}),
          },
          font: {
            default: null,
            parseHTML: (el) => {
              const value = el.getAttribute('data-font');
              return isFont(value) ? value : null;
            },
            renderHTML: (a) =>
              isFont(a.font)
                ? { 'data-font': a.font, style: `font-family: ${FONT_STACKS[a.font]}` }
                : {},
          },
        },
      },
      {
        types: ['paragraph'],
        attributes: {
          variant: {
            default: null,
            parseHTML: (el) => isParagraphStyle(el.getAttribute('data-style')),
            renderHTML: (a) => (isParagraphStyle(a.variant) ? { 'data-style': a.variant } : {}),
          },
        },
      },
      {
        types: DECORATED,
        attributes: {
          decoration: {
            default: null,
            parseHTML: (el) => isDecoration(el.getAttribute('data-decoration')),
            renderHTML: (a) =>
              isDecoration(a.decoration) ? { 'data-decoration': a.decoration } : {},
          },
        },
      },
    ];
  },
  addKeyboardShortcuts() {
    // Alignement (raccourcis nommés `alignCenter`, `alignRight`, `alignJustify`) : la même touche
    // une seconde fois revient à gauche (Ctrl+Maj+L ouvre déjà la bibliothèque).
    const toggle = (value: Align) => () =>
      setAlign(this.editor, formatState(this.editor).align === value ? null : value);
    return {
      'Mod-Shift-e': toggle('center'),
      'Mod-Shift-r': toggle('right'),
      'Mod-Shift-j': toggle('justify'),
    };
  },
});

/** Blocs de texte (paragraphes, titres) touchés par la sélection, avec leur position. */
function textBlocks(editor: Editor): { node: PMNode; pos: number }[] {
  const { from, to } = editor.state.selection;
  const found: { node: PMNode; pos: number }[] = [];
  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (TEXT_BLOCKS.includes(node.type.name)) {
      found.push({ node, pos });
      return false;
    }
    return true;
  });
  return found;
}

const CELLS = new Set(['tableCell', 'tableHeader']);

/**
 * Blocs que la sélection décore (Focus, Bloc, fond), à toute profondeur. Une sélection qui touche
 * plusieurs blocs de son conteneur commun (la page, un encadré, le contenu d'un bloc dépliant, une
 * citation, une colonne…) les prend tous. Dans un seul bloc, c'est celui qui porte la poignée
 * (`handledIndex` : la première ligne d'un encadré est l'encadré, celle d'un élément de liste est
 * l'élément, le titre d'un bloc dépliant est le bloc dépliant) ; un élément de liste donne sa
 * liste. Un bloc qui ne porte pas `attr` (un encadré n'a pas de fond choisi) ne reçoit rien, et rien
 * ne remonte à son conteneur. Le texte d'une cellule reste le tableau, comme avant ; un bloc posé
 * dans une cellule (encadré, liste…) se décore lui-même.
 *
 * Avant, seuls les blocs de la page se décoraient : dans des colonnes, rien ne se passait, et dans
 * un encadré ou un bloc dépliant le conteneur entier était décoré, quel que soit le bloc du curseur.
 */
function formatBlocks(editor: Editor, attr: string): { node: PMNode; pos: number }[] {
  const { doc, selection } = editor.state;
  const { $from, $to } = selection;
  let depth = $from.sharedDepth($to.pos);
  while (depth > 0 && !holdsBlocks($from.node(depth))) depth--;
  const start = $from.start(depth);
  const touched: { node: PMNode; pos: number }[] = [];
  $from.node(depth).forEach((node, offset) => {
    const pos = start + offset;
    if (pos + node.nodeSize > selection.from && pos < selection.to) touched.push({ node, pos });
    else if (selection.empty && pos <= selection.from && selection.from <= pos + node.nodeSize)
      touched.push({ node, pos });
  });
  if (touched.length > 1 && !selection.empty) return touched;

  // Un seul bloc : sa lignée, du premier niveau au plus profond.
  const chain: { node: PMNode; pos: number }[] = [];
  for (let d = 1; d <= $from.depth; d++) chain.push({ pos: $from.before(d), node: $from.node(d) });
  if (selection instanceof NodeSelection && selection.node.isBlock)
    chain.push({ pos: selection.from, node: selection.node });
  let index = handledIndex(doc, chain);
  if (index > 0 && chain[index].node.isTextblock && CELLS.has(chain[index - 1].node.type.name))
    index = chain.findLastIndex((link, i) => i < index && link.node.type.name === 'table');
  // Un élément de liste ne se décore pas seul : sa liste.
  if (index > 0 && ITEM_TYPES.has(chain[index].node.type.name)) index--;
  if (index < 0) return touched.slice(0, 1);
  return attr in chain[index].node.attrs ? [chain[index]] : [];
}

/** Change un attribut des blocs donnés, en une seule étape d'historique. */
function setAttr(
  editor: Editor,
  blocks: { node: PMNode; pos: number }[],
  attr: string,
  value: (node: PMNode) => unknown,
) {
  if (!blocks.length || !editor.isEditable) return false;
  const tr = editor.state.tr;
  for (const { node, pos } of blocks) {
    if (!(attr in node.attrs)) continue;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attr]: value(node) });
  }
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

export const setAlign = (editor: Editor, align: Align | null) =>
  setAttr(editor, textBlocks(editor), 'align', () => align);

export const setFont = (editor: Editor, font: FontStack | null) =>
  setAttr(editor, textBlocks(editor), 'font', () => font);

/** Retrait : dans une liste, l'élément descend ou remonte d'un niveau ; sinon, un cran (0 à 4). */
export function changeIndent(editor: Editor, delta: 1 | -1) {
  const list = ['listItem', 'taskItem'].find((type) => editor.isActive(type));
  if (list) {
    const chain = editor.chain().focus();
    return delta > 0 ? chain.sinkListItem(list).run() : chain.liftListItem(list).run();
  }
  return setAttr(
    editor,
    textBlocks(editor),
    'indent',
    (n) => indentOf(n.attrs.indent) + delta || null,
  );
}

/** Décoration Focus ou Bloc des blocs de la sélection, dans leur conteneur (`null` : aucune). */
export const setDecoration = (editor: Editor, decoration: Decoration | null) =>
  setAttr(editor, formatBlocks(editor, 'decoration'), 'decoration', () => decoration);

/** Style de texte : titres (niveaux 1 à 3), ou paragraphe Fort, Corps ou Légende. */
export function setTextStyle(editor: Editor, style: TextStyleId) {
  const chain = editor.chain().focus();
  const level = { title: 1, subtitle: 2, heading: 3 }[style as 'title'];
  if (level) return chain.setHeading({ level: level as 1 | 2 | 3 }).run();
  chain.setParagraph().run();
  return setAttr(editor, textBlocks(editor), 'variant', () =>
    style === 'strong' || style === 'caption' ? style : null,
  );
}

/** État du format au curseur, pour le panneau (premier bloc de texte de la sélection). */
export interface FormatState {
  textStyle: TextStyleId | null;
  align: Align;
  indent: number;
  font: FontStack | null;
  decoration: Decoration | null;
  /** Fond du bloc que `setBlockBackground` changerait. */
  background: string | null;
}

export function formatState(editor: Editor): FormatState {
  const block = textBlocks(editor)[0]?.node;
  const top = formatBlocks(editor, 'decoration')[0]?.node;
  let textStyle: TextStyleId | null = null;
  if (block?.type.name === 'heading')
    textStyle =
      (['title', 'subtitle', 'heading'] as const)[(block.attrs.level as number) - 1] ?? null;
  else if (block?.type.name === 'paragraph')
    textStyle = isParagraphStyle(block.attrs.variant) ?? 'body';
  return {
    textStyle,
    align: isAlign(block?.attrs.align) ?? 'left',
    indent: indentOf(block?.attrs.indent),
    font: isFont(block?.attrs.font) ? block.attrs.font : null,
    decoration: isDecoration(top?.attrs.decoration),
    background:
      (formatBlocks(editor, 'background')[0]?.node.attrs.background as string | null) ?? null,
  };
}

/**
 * Fond (attribut `background` de `BlockColor`) des blocs de la sélection, dans leur conteneur :
 * teinte nommée, couleur libre ou dégradé. `setNodeAttribute` ne remplace pas le bloc : la sélection
 * et le focus ne bougent pas pendant un réglage en direct.
 */
export function setBlockBackground(editor: Editor, background: string | null, live?: UndoGroup) {
  const blocks = formatBlocks(editor, 'background').filter(
    ({ node }) => 'background' in node.attrs,
  );
  if (!blocks.length || !editor.isEditable) return;
  // Ni teinte, ni couleur, ni dégradé lisible : rien n'est enregistré.
  if (background !== null && !blockBackgroundHtml(background, CALLOUT_TONES)['data-bg']) return;
  const { tr } = editor.state;
  for (const { pos } of blocks) tr.setNodeAttribute(pos, 'background', background);
  sendPaint(editor, tr, live);
}
