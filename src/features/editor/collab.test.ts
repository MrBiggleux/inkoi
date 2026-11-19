import { Editor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DOC_ATTRS, DocAttrsSync, FRAGMENT, fromBase64, toBase64, yDocToJson } from './collab';
import { documentExtensions } from './extensions';

// Éditeurs détruits après chaque test (minuteurs de ProseMirror, voir italic.test.ts).
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function editorOn(doc: Y.Doc) {
  const editor = new Editor({
    extensions: [
      ...documentExtensions('page', true),
      Collaboration.configure({ document: doc, field: FRAGMENT }),
      DocAttrsSync.configure({ document: doc }),
    ],
  });
  editors.push(editor);
  return editor;
}

const decorations = [{ id: 'd1', motif: 'feuille', x: 0.2, y: 0.4 }];

describe('documents en Yjs : éditeur (#101)', () => {
  it('deux éditeurs sur deux appareils fusionnent leurs saisies', () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const [ea, eb] = [editorOn(a), editorOn(b)];
    ea.commands.setContent('<p>Commun</p>');
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(eb.getText()).toBe('Commun');
    // Saisies parallèles, échangées ensuite dans les deux sens.
    ea.commands.insertContentAt(ea.state.doc.content.size, '<p>de A</p>');
    eb.commands.insertContentAt(eb.state.doc.content.size, '<p>de B</p>');
    const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
    const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
    Y.applyUpdate(b, fromA);
    Y.applyUpdate(a, fromB);
    expect(ea.getText()).toBe(eb.getText());
    expect(ea.getText()).toContain('de A');
    expect(ea.getText()).toContain('de B');
    // Le JSON dérivé du `Y.Doc` est celui de l'éditeur (à la normalisation près).
    expect(yDocToJson(a).content).toHaveLength(ea.getJSON().content!.length);
  });

  it('les décorations de la page voyagent avec le document et s’annulent par Ctrl+Z', () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const [ea, eb] = [editorOn(a), editorOn(b)];
    ea.view.dispatch(ea.state.tr.setDocAttribute('decorations', decorations));
    expect(a.getMap(DOC_ATTRS).get('decorations')).toEqual(decorations);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(eb.state.doc.attrs.decorations).toEqual(decorations);
    // Dans le JSON enregistré (contenu de la page) et dans le JSON dérivé.
    expect(eb.getJSON().attrs?.decorations).toEqual(decorations);
    expect(yDocToJson(b).attrs).toEqual({ decorations });
    // Retirée ici : retirée là-bas.
    eb.view.dispatch(eb.state.tr.setDocAttribute('decorations', null));
    expect(b.getMap(DOC_ATTRS).has('decorations')).toBe(false);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    expect(ea.state.doc.attrs.decorations).toBeNull();
    // Annuler (historique de Yjs) rétablit la décoration.
    eb.commands.undo();
    expect(eb.state.doc.attrs.decorations).toEqual(decorations);
    expect(b.getMap(DOC_ATTRS).get('decorations')).toEqual(decorations);
  });

  it('base64 aller-retour', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 251);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});
