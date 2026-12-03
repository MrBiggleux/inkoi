// Imbrications et synchronisation : deux appareils qui imbriquent chacun de son côté gardent tout,
// et le schéma des conteneurs est celui de la version 0.2.0-beta.1 (un appareil d'une version
// d'avant lit et réécrit tel quel tout ce que ces commandes produisent, ADR 0020 §7).
import { Editor, type JSONContent } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DocAttrsSync, FRAGMENT, normalizePm, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { insertById } from './insertBlocks';
import { linkPreviewToParagraph, paragraphToLinkPreview } from './linkLayout';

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

/** Échange les modifications des deux appareils, dans les deux sens. */
function exchange(a: Y.Doc, b: Y.Doc) {
  const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
  const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(b, fromA);
  Y.applyUpdate(a, fromB);
}

const p = (text = ''): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
const linkParagraph = (text: string, href: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }],
});
const task = (...content: JSONContent[]): JSONContent => ({
  type: 'taskItem',
  attrs: { checked: false },
  content,
});
const tasks = (...content: JSONContent[]): JSONContent => ({ type: 'taskList', content });
const callout = (...content: JSONContent[]): JSONContent => ({ type: 'callout', content });

const outline = (node: PMNode): string =>
  node.isTextblock
    ? `${node.type.name}${node.textContent ? `"${node.textContent}"` : ''}`
    : node.isLeaf
      ? node.type.name
      : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;

function cursorIn(editor: Editor, text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === text) at = pos + 1 + node.content.size;
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  return at;
}

/** Deux appareils sur la même page, déjà synchronisés. */
function devices(...content: JSONContent[]) {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  const [ea, eb] = [editorOn(a), editorOn(b)];
  ea.commands.setContent({ type: 'doc', content });
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  expect(outline(eb.state.doc)).toBe(outline(ea.state.doc));
  return { a, b, ea, eb };
}

describe('imbrications : deux appareils gardent tout', () => {
  it('une carte posée dans une tâche imbriquée ici, du texte tapé là-bas', () => {
    const { a, b, ea, eb } = devices(
      tasks(
        task(
          p('Check the application'),
          tasks(task(linkParagraph('Library (DEV)', 'https://dev.exemple.org/library'))),
        ),
        task(p('Deploy')),
      ),
      p('Fin'),
    );
    cursorIn(ea, 'Library (DEV)');
    expect(paragraphToLinkPreview(ea)).toBe(true);
    cursorIn(eb, 'Deploy');
    eb.commands.insertContent(' Azure Functions');
    exchange(a, b);
    const expected =
      'taskList(taskItem(paragraph"Check the application" ' +
      'taskList(taskItem(paragraph linkPreview))) ' +
      'taskItem(paragraph"Deploy Azure Functions"))';
    expect(outline(ea.state.doc.child(0))).toBe(expected);
    expect(outline(eb.state.doc.child(0))).toBe(expected);
    expect(() => eb.state.doc.check()).not.toThrow();
    // Le JSON enregistré par le cœur (dérivé du `Y.Doc`) est celui de l'éditeur.
    expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(eb.getJSON()));
    // Retour au texte là-bas : le lien revient à sa place sur les deux appareils.
    let card = -1;
    eb.state.doc.descendants((node, pos) => {
      if (node.type.name === 'linkPreview') card = pos;
    });
    eb.commands.setNodeSelection(card);
    expect(linkPreviewToParagraph(eb)).toBe(true);
    exchange(a, b);
    const back =
      'taskList(taskItem(paragraph"Check the application" ' +
      'taskList(taskItem(paragraph"Library (DEV)"))) ' +
      'taskItem(paragraph"Deploy Azure Functions"))';
    expect(outline(ea.state.doc.child(0))).toBe(back);
    expect(outline(eb.state.doc.child(0))).toBe(back);
  });

  it('un bloc dépliant inséré dans un encadré ici, un encadré dans une tâche là-bas', () => {
    const { a, b, ea, eb } = devices(
      callout(p('Encadré'), p('Suite')),
      tasks(task(p('Tâche'), p('Ligne'))),
      p('Fin'),
    );
    cursorIn(ea, 'Suite');
    insertById(ea, 'toggle');
    cursorIn(eb, 'Ligne');
    insertById(eb, 'callout');
    exchange(a, b);
    expect(outline(ea.state.doc)).toBe(outline(eb.state.doc));
    const [box, list] = [ea.state.doc.child(0), ea.state.doc.child(1)];
    expect(outline(box)).toMatch(/^callout\(paragraph"Encadré" paragraph"Suite" details\(/);
    expect(outline(list)).toMatch(
      /^taskList\(taskItem\(paragraph"Tâche" paragraph"Ligne" callout\(/,
    );
    expect(() => ea.state.doc.check()).not.toThrow();
    expect(normalizePm(yDocToJson(a))).toEqual(normalizePm(ea.getJSON()));
  });

  it('un paragraphe entré dans l’encadré par Tab ici, un autre bloc modifié là-bas : les deux sont gardés', () => {
    const { a, b, ea, eb } = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    cursorIn(ea, 'Texte');
    ea.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(outline(ea.state.doc.child(0))).toBe('callout(paragraph"Encadré" paragraph"Texte")');
    cursorIn(eb, 'Fin');
    eb.commands.insertContent(' de page');
    exchange(a, b);
    expect(outline(ea.state.doc)).toBe(outline(eb.state.doc));
    expect(outline(ea.state.doc)).toContain('callout(paragraph"Encadré" paragraph"Texte")');
    expect(ea.state.doc.textContent).toContain('Fin de page');
  });

  // Limite connue, fixée ici pour qu'elle ne change pas sans qu'on le voie : déplacer un bloc, c'est
  // le supprimer puis l'insérer ailleurs (au clavier comme par la poignée, au premier niveau
  // aussi). Ce qu'un autre appareil tape dans ce bloc au même moment va au bloc supprimé.
  it('le même paragraphe entré dans l’encadré par Tab ici et modifié là-bas : la frappe faite là-bas est perdue, la page reste la même et valide des deux côtés', () => {
    const { a, b, ea, eb } = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    cursorIn(ea, 'Texte');
    ea.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    cursorIn(eb, 'Texte');
    eb.commands.insertContent(' modifié');
    exchange(a, b);
    const merged = 'doc(callout(paragraph"Encadré" paragraph"Texte") paragraph"Fin")';
    expect(outline(ea.state.doc)).toBe(merged);
    expect(outline(eb.state.doc)).toBe(merged);
    expect(() => ea.state.doc.check()).not.toThrow();
    expect(() => eb.state.doc.check()).not.toThrow();
    expect(normalizePm(yDocToJson(a))).toEqual(normalizePm(ea.getJSON()));
    expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(eb.getJSON()));
  });
});

describe('schéma des conteneurs : celui des versions d’avant', () => {
  // Relevé sur v0.2.0-beta.1 (`git show v0.2.0-beta.1:src/features/editor/blocks.tsx` et les
  // extensions de Tiptap) : aucune de ces expressions n'a changé. Les modifier change ce qu'un
  // appareil d'une version d'avant accepte : c'est une décision d'architecture (ADR 0020 §7), pas
  // une retouche de cet essai.
  const CONTENT: Record<string, string> = {
    doc: 'block+',
    blockquote: 'block+',
    bulletList: 'listItem+',
    listItem: 'paragraph block*',
    orderedList: 'listItem+',
    taskList: 'taskItem+',
    taskItem: 'paragraph block*',
    bulletLog: 'bulletEntry+',
    bulletEntry: 'paragraph block*',
    details: 'detailsSummary detailsContent',
    detailsContent: 'block+',
    callout: 'block+',
    columns: 'column+',
    column: 'block+',
    table: 'tableRow+',
    tableCell: 'block+',
    tableHeader: 'block+',
    tableRow: '(tableCell | tableHeader)*',
    fileBox: 'attachment*',
  };

  it('les conteneurs acceptent ce qu’ils acceptaient', () => {
    const editor = new Editor({ extensions: documentExtensions('D') });
    editors.push(editor);
    const found = Object.fromEntries(
      Object.entries(editor.schema.nodes)
        .filter(([, type]) => !type.isLeaf && !type.inlineContent)
        .map(([name, type]) => [name, type.spec.content]),
    );
    expect(found).toEqual(CONTENT);
    expect(editor.schema.nodes.detailsSummary.spec.content).toBe('text*');
  });
});
