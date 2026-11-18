import Document from '@tiptap/extension-document';

/**
 * Document avec ses décorations (#91) : un attribut du nœud racine. Elles font partie du contenu
 * de la page (enregistrées, synchronisées, exportées dans l'archive) et passent par l'historique
 * de l'éditeur (Ctrl+Z annule une décoration posée ou déplacée).
 */
export const DecoratedDocument = Document.extend({
  addAttributes() {
    return {
      decorations: {
        default: null,
        // Jamais lu ni écrit en HTML (copier-coller) : propre à la page.
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
    };
  },
});
