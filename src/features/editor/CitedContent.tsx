import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useMemo } from 'react';
import type { DocNode } from './blockRefs';
import { documentExtensions } from './extensions';

/**
 * Contenu d'un bloc cité (#21), rendu par un éditeur en lecture seule avec le schéma complet des
 * documents : encadrés, listes, images, équations s'affichent comme dans leur page. Chargé à la
 * demande par `BlockRefView` (et le cycle `extensions` → bloc → `extensions` est ainsi rompu).
 */
export default function CitedContent({ pageId, content }: { pageId: string; content: DocNode[] }) {
  // Astuce React : `useMemo` garde le même tableau d'extensions d'un rendu à l'autre ; un
  // nouveau tableau à chaque rendu recréerait l'éditeur.
  // En lecture seule : le bloc cité seul, sans paragraphe ajouté en fin de document.
  const extensions = useMemo(() => documentExtensions(pageId, false, true), [pageId]);
  const editor = useEditor({ extensions, content: { type: 'doc', content }, editable: false }, [
    extensions,
  ]);
  // Le bloc source a changé : le contenu suit, sans recréer l'éditeur.
  useEffect(() => {
    if (editor && !editor.isDestroyed)
      editor.commands.setContent({ type: 'doc', content }, { emitUpdate: false });
  }, [editor, content]);
  return <EditorContent editor={editor} className="block-ref-content" />;
}
