import { Editor, getSchema } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DocAttrsSync, FRAGMENT, fromBase64 } from '@/features/editor/collab';
import { documentExtensions } from '@/features/editor/extensions';
import guide from '../../crates/inkoi-core/tests/fixtures/craft_schema.json';

/**
 * Import Craft produit par le cœur Rust (`craft::tests::contenu_accepte_par_l_editeur`) : le
 * contenu et son amorce Yjs, relus comme dans l'application. Un nœud refusé mettrait la page en
 * lecture seule (« éléments que cette version ne sait pas afficher »).
 */
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

describe('import Craft : contenu accepté par l’éditeur', () => {
  it('chaque nœud respecte le schéma', () => {
    const schema = getSchema(documentExtensions('page', true));
    expect(() => schema.nodeFromJSON(guide.content).check()).not.toThrow();
  });

  it('l’amorce Yjs s’ouvre sans erreur de contenu', () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(guide.update));
    const errors: string[] = [];
    const editor = new Editor({
      extensions: [
        ...documentExtensions('page', true),
        Collaboration.configure({ document: doc, field: FRAGMENT }),
        DocAttrsSync.configure({ document: doc }),
      ],
      enableContentCheck: true,
      onContentError: ({ error }) => errors.push(error.message),
    });
    editors.push(editor);
    expect(errors).toEqual([]);
    expect(editor.getText()).toContain('Favorite Chefs');
  });
});
