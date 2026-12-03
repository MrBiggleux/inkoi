import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type EditorState } from '@tiptap/pm/state';
import { t } from '@/i18n';
import { fetchLinkPreview } from '@/lib/links';
import {
  noteOf,
  ownText,
  PREVIEW_PENDING,
  shownTexts,
  siteTexts,
  text,
  type Attrs,
  type LinkLayout,
  type LinkText,
} from '@/lib/linkLayout';
import { toast } from '@/store/toasts';
import { ITEM_TYPES, openSlot, slotAfter } from './nesting';

/* Commandes de l'éditeur pour la disposition et les textes d'un aperçu de lien (`@/lib/linkLayout`). */

/**
 * Bloc d'aperçu sélectionné, avec sa position : sélection de nœud, ou sélection de texte qui
 * l'entoure exactement (celle que y-prosemirror rend après une modification venue d'un autre
 * appareil, au lieu de la sélection de nœud d'avant).
 */
export function selectedLinkPreview(state: EditorState): { node: PMNode; pos: number } | null {
  const { selection } = state;
  if (selection instanceof NodeSelection)
    return selection.node.type.name === 'linkPreview'
      ? { node: selection.node, pos: selection.from }
      : null;
  const node = state.doc.nodeAt(selection.from);
  return node?.type.name === 'linkPreview' && selection.to === selection.from + node.nodeSize
    ? { node, pos: selection.from }
    : null;
}

/**
 * Change des attributs du bloc sélectionné, ou de celui qui était à `at` (réponse arrivée après un
 * aller-retour : il doit être encore là, à la même adresse).
 */
export function setLinkPreviewAttrs(
  editor: Editor,
  attrs: Attrs,
  at?: { pos: number; url: string },
): boolean {
  const { state } = editor;
  let pos: number;
  if (at) {
    const node = state.doc.nodeAt(at.pos);
    if (node?.type.name !== 'linkPreview' || node.attrs.url !== at.url) return false;
    pos = at.pos;
  } else {
    const found = selectedLinkPreview(state);
    if (!found) return false;
    pos = found.pos;
  }
  const { tr } = state;
  // Pas de remplacement du nœud (`AttrStep`) : une sélection posée sur lui y reste.
  for (const [key, value] of Object.entries(attrs)) tr.setNodeAttribute(pos, key, value);
  editor.view.dispatch(tr);
  return true;
}

/**
 * Rend au bloc sélectionné le titre (ou la description) du site : le champ est vidé, et le texte
 * noté du site se montre. Sans note (site jamais lu pour ce bloc), le site est relu d'abord ; s'il
 * n'a pas ce texte, rien n'est effacé et un message le dit.
 */
export async function restoreSiteText(editor: Editor, key: LinkText): Promise<boolean> {
  const found = selectedLinkPreview(editor.state);
  if (!found) return false;
  const { attrs } = found.node;
  const at = { pos: found.pos, url: String(attrs.url ?? '') };
  let note = noteOf(attrs, key);
  const read: Attrs = {};
  if (note === undefined) {
    try {
      Object.assign(read, siteTexts(await fetchLinkPreview(at.url)));
    } catch {
      toast(t('editor.links.unavailable'), 'error');
      return false;
    }
    note = text(read[key === 'title' ? 'siteTitle' : 'siteDescription']);
  }
  if (note === null) {
    setLinkPreviewAttrs(editor, read, at);
    toast(t(key === 'title' ? 'editor.links.noSiteTitle' : 'editor.links.noSiteDescription'));
    return false;
  }
  return setLinkPreviewAttrs(editor, { ...read, [key]: null }, at);
}

/**
 * Paragraphe du curseur (ou de `pos`) qui ne contient qu'un lien externe, et dont une carte peut
 * prendre la place là où il est, à toute profondeur : page, colonne, citation, encadré, bloc
 * dépliant, cellule… (`place: 'replace'`). Dans un élément de liste, dont le premier bloc ne peut
 * être qu'un paragraphe, la carte se pose juste après ce paragraphe, vidé (`place: 'after'`) : la
 * tâche ou la puce garde sa case, et montre la carte au lieu du texte.
 */
export function linkOnlyParagraph(
  state: EditorState,
  pos?: number,
): {
  from: number;
  to: number;
  url: string;
  text: string;
  node: PMNode;
  place: 'replace' | 'after';
} | null {
  const $from = pos === undefined ? state.selection.$from : state.doc.resolve(pos);
  const $to = pos === undefined ? state.selection.$to : $from;
  const parent = $from.parent;
  const type = state.schema.nodes.linkPreview;
  if (!type || parent.type.name !== 'paragraph' || !$from.sameParent($to) || !parent.childCount)
    return null;
  const container = $from.node($from.depth - 1);
  const index = $from.index($from.depth - 1);
  const place = container.canReplaceWith(index, index + 1, type)
    ? 'replace'
    : ITEM_TYPES.has(container.type.name) && container.canReplaceWith(index + 1, index + 1, type)
      ? 'after'
      : null;
  if (!place) return null;
  let url: string | null = null;
  let ok = true;
  parent.forEach((child) => {
    const href = child.isText
      ? (child.marks.find((mark) => mark.type.name === 'link')?.attrs.href as string | undefined)
      : undefined;
    if (!href || !/^https?:\/\//i.test(href) || (url !== null && href !== url)) ok = false;
    else url = href;
  });
  if (!ok || !url || !parent.textContent.trim()) return null;
  return {
    from: $from.before(),
    to: $from.after(),
    url,
    text: parent.textContent.trim(),
    node: parent,
    place,
  };
}

/** Mise en forme du paragraphe qu'une carte ne garde pas : alignement, retrait, police, marques. */
function droppedFormat(paragraph: PMNode, kept: boolean): boolean {
  const { align, indent, font } = paragraph.attrs;
  // Paragraphe gardé (élément de liste) : son alignement, son retrait et sa police restent.
  if (!kept && (align || indent || font)) return true;
  let dropped = false;
  paragraph.forEach((child) => {
    for (const mark of child.marks)
      if (mark.type.name !== 'link' || mark.attrs.title || mark.attrs.target) dropped = true;
  });
  return dropped;
}

/**
 * Transforme le paragraphe du curseur (ou de `pos`), s'il ne contient qu'un lien, en bloc d'aperçu
 * (pages importées de Craft avant ce lot, lien collé dans le texte). Le texte du lien devient le
 * titre, sauf s'il n'est que l'adresse ; la décoration suit ; l'aperçu se charge quand le bloc est à
 * l'écran (`pending` : une version d'avant ne le recharge pas, et garde ce titre).
 *
 * Refusé, avec un message, pour un paragraphe que d'autres blocs citent (`blockId`, posé à la
 * première citation) : la carte n'est pas citable, la citation perdrait son bloc. Ce que la carte
 * ne garde pas (gras, alignement, attributs du lien) est signalé ; ⌘Z le rend.
 */
export function paragraphToLinkPreview(
  editor: Editor,
  layout: LinkLayout | null = null,
  pos?: number,
): boolean {
  const found = linkOnlyParagraph(editor.state, pos);
  const type = editor.schema.nodes.linkPreview;
  if (!found || !type) return false;
  if (found.node.attrs.blockId) {
    toast(t('editor.links.citedParagraph'), 'error');
    return false;
  }
  const title = found.text === found.url ? null : found.text;
  const kept = found.place === 'after';
  // Paragraphe gardé : sa décoration reste sur lui.
  const decoration = kept ? null : (found.node.attrs.decoration ?? null);
  const node = type.create({ url: found.url, status: PREVIEW_PENDING, title, layout, decoration });
  const { tr } = editor.state;
  // Élément de liste : le paragraphe se vide et reste en tête, la carte le suit.
  if (kept) tr.delete(found.from + 1, found.to - 1).insert(found.from + 2, node);
  else tr.replaceWith(found.from, found.to, node);
  tr.setSelection(NodeSelection.create(tr.doc, kept ? found.from + 2 : found.from));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  if (droppedFormat(found.node, kept)) toast(t('editor.links.formatDropped'));
  return true;
}

/**
 * Pose un bloc d'aperçu (ou la carte d'un connecteur) pour un lien qui n'est pas seul dans son
 * paragraphe : juste après ce paragraphe, dans son conteneur (élément de liste, encadré, bloc
 * dépliant, citation, cellule…), jamais après le bloc de premier niveau. Le texte ne bouge pas.
 * Depuis le titre d'un bloc dépliant, la carte entre au début de son contenu, qui s'ouvre.
 */
export function insertPreviewAfter(
  editor: Editor,
  pos: number,
  block: { type: string; attrs: Record<string, unknown> },
): boolean {
  const { state } = editor;
  const type = state.schema.nodes[block.type];
  const slot = slotAfter(state.doc.resolve(pos));
  const $slot = state.doc.resolve(slot.pos);
  if (!type || !$slot.parent.canReplaceWith($slot.index(), $slot.index(), type)) return false;
  const tr = openSlot(state.tr.insert(slot.pos, type.create(block.attrs)), slot);
  tr.setSelection(NodeSelection.create(tr.doc, slot.pos));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

/**
 * Remplace le bloc d'aperçu sélectionné par un lien dans un paragraphe : le titre affiché (saisi, ou
 * celui du site, ou l'adresse), la décoration du bloc. Une description saisie suit dans un second
 * paragraphe plutôt que de disparaître, sauf si elle est égale à la note du site. Dans le doute
 * (pas de note : carte d'avant ce lot, ou notes retirées par une version d'avant), elle suit : un
 * paragraphe en trop s'efface d'une touche, une saisie perdue ne se retrouve pas.
 */
export function linkPreviewToParagraph(editor: Editor): boolean {
  const found = selectedLinkPreview(editor.state);
  if (!found) return false;
  const { attrs } = found.node;
  const url = String(attrs.url ?? '');
  const shown = shownTexts({ ...attrs, layout: 'small' });
  const decoration = attrs.decoration ?? null;
  const linkText = shown.title ?? url;
  // Carte posée après le premier paragraphe, resté vide, d'un élément de liste : le lien y retourne.
  const { state } = editor;
  const $card = state.doc.resolve(found.pos);
  const head =
    $card.index() === 1 && ITEM_TYPES.has($card.parent.type.name) ? $card.nodeBefore : null;
  if (head?.type.name === 'paragraph' && !head.content.size && state.schema.marks.link) {
    const { schema } = state;
    const inside = found.pos - 1;
    const own = ownText(attrs, 'description') ? text(attrs.description) : null;
    const tr = state.tr;
    if (own)
      tr.replaceWith(
        found.pos,
        found.pos + found.node.nodeSize,
        schema.nodes.paragraph.create(null, schema.text(own)),
      );
    else tr.delete(found.pos, found.pos + found.node.nodeSize);
    tr.insert(inside, schema.text(linkText, [schema.marks.link.create({ href: url })]));
    tr.setSelection(TextSelection.create(tr.doc, inside + linkText.length));
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
    return true;
  }
  const paragraph = (content: Record<string, unknown>[]) => ({
    type: 'paragraph',
    attrs: { decoration },
    content,
  });
  const blocks = [
    paragraph([{ type: 'text', text: linkText, marks: [{ type: 'link', attrs: { href: url } }] }]),
    ...(ownText(attrs, 'description')
      ? [paragraph([{ type: 'text', text: text(attrs.description)! }])]
      : []),
  ];
  return editor
    .chain()
    .focus()
    .insertContentAt({ from: found.pos, to: found.pos + found.node.nodeSize }, blocks)
    .run();
}
