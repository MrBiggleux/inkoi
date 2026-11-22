import { Editor, type JSONContent } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DocAttrsSync, FRAGMENT, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { footnotePreview, footnoteText, isEmptyFootnote, readFootnote } from './footnoteModel';
import { footnoteContents, footnoteKey, footnotePositions, useFootnoteEdit } from './footnotes';

const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useFootnoteEdit.setState({ target: null });
});

const note = (text: string) => ({ type: 'footnote', attrs: { content: [{ type: 'text', text }] } });

function editorWith(content: JSONContent[], extra: { collab?: Y.Doc } = {}) {
  const editor = new Editor({
    extensions: [
      ...documentExtensions('page', !!extra.collab),
      ...(extra.collab
        ? [
            Collaboration.configure({ document: extra.collab, field: FRAGMENT }),
            DocAttrsSync.configure({ document: extra.collab }),
          ]
        : []),
    ],
    content: extra.collab ? undefined : { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

const texts = (editor: Editor) =>
  footnoteContents(editor.state).map((c) => footnoteText(readFootnote({ content: c })));

describe('notes de bas de page : modèle', () => {
  it('lit le texte d’une note, même abîmé', () => {
    expect(readFootnote({ content: [{ type: 'text', text: 'a' }, 3, null] })).toEqual([
      { type: 'text', text: 'a' },
    ]);
    expect(readFootnote({ content: 'pas un tableau' })).toEqual([]);
    expect(readFootnote(undefined)).toEqual([]);
  });

  it('texte brut, aperçu et note vide', () => {
    const content = [
      { type: 'text', text: 'Voir ' },
      { type: 'pageMention', attrs: { pageId: 'p', title: 'Chapitre 2' } },
      { type: 'hardBreak' },
      { type: 'text', text: 'p. 12', marks: [{ type: 'italic' }] },
    ];
    expect(footnoteText(content)).toBe('Voir Chapitre 2 p. 12');
    expect(footnotePreview(content, 10)).toBe('Voir Chap…');
    expect(isEmptyFootnote([])).toBe(true);
    expect(isEmptyFootnote([{ type: 'text', text: '  ' }, { type: 'hardBreak' }])).toBe(true);
    expect(isEmptyFootnote([{ type: 'personMention', attrs: { name: 'Ana' } }])).toBe(false);
  });
});

describe('notes de bas de page : éditeur', () => {
  it('numérote les notes dans l’ordre du document, y compris dans les listes', () => {
    const editor = editorWith([
      { type: 'paragraph', content: [{ type: 'text', text: 'Un' }, note('première')] },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [note('deuxième'), note('troisième')] }],
          },
        ],
      },
    ]);
    expect(texts(editor)).toEqual(['première', 'deuxième', 'troisième']);
    const numbers = [...editor.view.dom.querySelectorAll('.footnote-ref button')].map(
      (b) => b.textContent,
    );
    expect(numbers).toEqual(['1', '2', '3']);
  });

  it('ajouter ou supprimer une note renumérote les suivantes', () => {
    const editor = editorWith([
      { type: 'paragraph', content: [{ type: 'text', text: 'Début ' }, note('A'), note('B')] },
    ]);
    // Nouvelle note au début : elle devient la première.
    editor.commands.setTextSelection(1);
    editor.commands.insertFootnote();
    expect(footnotePositions(editor.state)).toHaveLength(3);
    expect(texts(editor)).toEqual(['', 'A', 'B']);
    // Suppression de la note « A » : « B » devient la deuxième.
    const [, posA] = footnotePositions(editor.state);
    editor.view.dispatch(editor.state.tr.delete(posA, posA + 1));
    expect(texts(editor)).toEqual(['', 'B']);
    const numbers = [...editor.view.dom.querySelectorAll('.footnote-ref button')].map(
      (b) => b.textContent,
    );
    expect(numbers).toEqual(['1', '2']);
  });

  it('la frappe ordinaire suit les positions sans reparcourir le document', () => {
    const editor = editorWith([
      { type: 'paragraph', content: [{ type: 'text', text: 'Avant ' }, note('A')] },
      { type: 'paragraph', content: [note('B')] },
    ]);
    const before = footnoteKey.getState(editor.state)!;
    editor.commands.insertContentAt(1, 'Texte ajouté ');
    const after = footnoteKey.getState(editor.state)!;
    // Même ensemble de décorations, déplacé (pas un nouveau parcours).
    expect(after.positions).toEqual(before.positions.map((p) => p + 'Texte ajouté '.length));
    expect(after.positions.map((p) => editor.state.doc.nodeAt(p)?.type.name)).toEqual([
      'footnote',
      'footnote',
    ]);
    // Déplacer un paragraphe qui contient une note : nouvel ordre.
    const first = editor.state.doc.child(0);
    const tr = editor.state.tr;
    tr.delete(0, first.nodeSize);
    tr.insert(tr.doc.content.size, first);
    editor.view.dispatch(tr);
    expect(texts(editor)).toEqual(['B', 'A']);
  });

  it('un document à 200 notes reste rapide à la saisie', () => {
    const paragraphs = Array.from({ length: 200 }, (_, i) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `Paragraphe ${i} ` }, note(`note ${i}`)],
    }));
    const editor = editorWith(paragraphs);
    expect(footnotePositions(editor.state)).toHaveLength(200);
    const start = performance.now();
    for (let i = 0; i < 50; i++) editor.commands.insertContentAt(1, 'x');
    // Large marge (machines de CI lentes) : la frappe ne reparcourt pas les 200 notes.
    expect((performance.now() - start) / 50).toBeLessThan(16);
    expect(texts(editor)[199]).toBe('note 199');
  });

  it('le texte de la note voyage en Yjs, attribut compris', () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const ea = editorWith([], { collab: a });
    const eb = editorWith([], { collab: b });
    ea.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Texte' },
            {
              type: 'footnote',
              attrs: {
                content: [
                  { type: 'text', text: 'Source ', marks: [{ type: 'bold' }] },
                  {
                    type: 'text',
                    text: 'ici',
                    marks: [{ type: 'link', attrs: { href: 'https://exemple.org' } }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(texts(eb)).toEqual(['Source ici']);
    const json = yDocToJson(b);
    const footnote = (json.content![0].content as { type: string; attrs?: unknown }[])[1];
    expect(footnote.type).toBe('footnote');
    expect(footnote.attrs).toEqual({
      content: [
        { type: 'text', text: 'Source ', marks: [{ type: 'bold' }] },
        {
          type: 'text',
          text: 'ici',
          marks: [{ type: 'link', attrs: { href: 'https://exemple.org' } }],
        },
      ],
    });
  });
});
