import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, type EditorState } from '@tiptap/pm/state';
import { PanelTop, Play, RectangleHorizontal, type LucideIcon } from 'lucide-react';
import type { Translate } from '@/i18n';
import { isInlineImage, type AttachmentRef } from '@/lib/attachments';
import type { AttachmentLayout } from '@/lib/attachmentLayout';

/* Commandes de l'éditeur pour la disposition d'une pièce jointe (`@/lib/attachmentLayout`). */

/** Les icônes des dispositions d'un aperçu de lien (onglet Format). */
export const ATTACHMENT_LAYOUT_ICONS: Record<AttachmentLayout, LucideIcon> = {
  row: RectangleHorizontal,
  card: PanelTop,
  player: Play,
};

/** Nom d'une disposition, avec les mots des aperçus de lien (« Intégré » pour une image). */
export const attachmentLayoutLabel = (
  t: Translate,
  layout: AttachmentLayout,
  file: Pick<AttachmentRef, 'id' | 'mime'>,
) =>
  t(
    layout === 'player' && isInlineImage(file)
      ? 'editor.links.layouts.embedded'
      : `editor.links.layouts.${layout}`,
  );

/**
 * Pièce jointe sélectionnée dont la disposition se choisit, avec sa position. Pas dans un encart de
 * fichiers, qui reste une liste, ni un bloc encore vide (zone d'import, enregistreur). Comme pour un
 * aperçu de lien, une sélection de texte qui l'entoure exactement vaut sélection.
 */
export function selectedAttachment(state: EditorState): { node: PMNode; pos: number } | null {
  const { selection } = state;
  const node =
    selection instanceof NodeSelection ? selection.node : state.doc.nodeAt(selection.from);
  if (node?.type.name !== 'attachment' || !node.attrs.id) return null;
  if (selection.to !== selection.from + node.nodeSize) return null;
  return selection.$from.parent.type.name === 'fileBox' ? null : { node, pos: selection.from };
}

/**
 * Change la disposition de la pièce jointe qui est à `pos`. Pas de remplacement du nœud
 * (`AttrStep`, comme `setLinkPreviewAttrs`) : la sélection posée sur lui y reste, et un autre
 * appareil ne reçoit que cet attribut.
 */
export function setAttachmentLayout(
  editor: Editor,
  pos: number | undefined,
  layout: AttachmentLayout,
): boolean {
  if (pos === undefined || !editor.isEditable) return false;
  if (editor.state.doc.nodeAt(pos)?.type.name !== 'attachment') return false;
  editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'layout', layout));
  return true;
}
