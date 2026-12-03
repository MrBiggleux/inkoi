// Stylet posé sur une ligne vide : le dessin se crée à la place de la ligne, dans son conteneur
// (encadré, bloc dépliant, citation, colonne, élément de liste), à tout niveau. Avant, seule une
// ligne vide de la page devenait un dessin.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentExtensions } from './extensions';

const p = (text = ''): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
const callout = (...content: JSONContent[]): JSONContent => ({ type: 'callout', content });
const quote = (...content: JSONContent[]): JSONContent => ({ type: 'blockquote', content });
const details = (...content: JSONContent[]): JSONContent => ({
  type: 'details',
  attrs: { open: true },
  content: [
    { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
    { type: 'detailsContent', content },
  ],
});
const task = (...content: JSONContent[]): JSONContent => ({
  type: 'taskItem',
  attrs: { checked: false },
  content,
});
const tasks = (...content: JSONContent[]): JSONContent => ({ type: 'taskList', content });
const columns = (...cols: JSONContent[][]): JSONContent => ({
  type: 'columns',
  content: cols.map((content) => ({ type: 'column', content })),
});
const table = (...cells: JSONContent[][]): JSONContent => ({
  type: 'table',
  content: [
    { type: 'tableRow', content: cells.map((content) => ({ type: 'tableCell', content })) },
  ],
});

const outline = (node: PMNode): string =>
  node.isTextblock
    ? `${node.type.name}${node.textContent ? `"${node.textContent}"` : ''}`
    : node.isLeaf
      ? node.type.name
      : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;
/** Plan de la page, sans la ligne vide que l'éditeur garde en fin de document. */
const tops = (editor: Editor) => {
  const { doc } = editor.state;
  const all = Array.from({ length: doc.childCount }, (_, i) => outline(doc.child(i)));
  return all.at(-1) === 'paragraph' ? all.slice(0, -1) : all;
};

const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  vi.restoreAllMocks();
});

function open(...content: JSONContent[]) {
  const editor = new Editor({
    extensions: documentExtensions('D'),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

/** Position dans la `nth`-ième ligne vide du document (hors la ligne de fin de page). */
function emptyLine(editor: Editor, nth = 0): number {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph' && !node.content.size) found.push(pos + 1);
  });
  return found[nth];
}

/**
 * Pointeur posé dans l'éditeur à la position `at` du document (jsdom ne met rien en page :
 * `posAtCoords` rend la position que l'essai désigne). Rend vrai si l'appui est pris.
 */
function pointerDown(editor: Editor, at: number, pointerType = 'pen', clientY = 0) {
  vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: at, inside: -1 });
  const event = new MouseEvent('pointerdown', {
    clientX: 10,
    clientY,
    button: 0,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperties(event, {
    pointerType: { value: pointerType },
    pointerId: { value: 1 },
    pressure: { value: 0.5 },
  });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('stylet sur une ligne vide : le dessin se crée dans le conteneur', () => {
  it.each([
    ['la page', [p('A'), p(), p('Fin')], ['paragraph"A"', 'drawing', 'paragraph"Fin"']],
    [
      'un encadré',
      [callout(p('A'), p()), p('Fin')],
      ['callout(paragraph"A" drawing)', 'paragraph"Fin"'],
    ],
    [
      'un bloc dépliant',
      [details(p()), p('Fin')],
      ['details(detailsSummary"Titre" detailsContent(drawing))', 'paragraph"Fin"'],
    ],
    [
      'une citation',
      [quote(p('A'), p()), p('Fin')],
      ['blockquote(paragraph"A" drawing)', 'paragraph"Fin"'],
    ],
    [
      'une colonne',
      [columns([p()], [p('B')]), p('Fin')],
      ['columns(column(drawing) column(paragraph"B"))', 'paragraph"Fin"'],
    ],
    [
      'la suite d’une tâche (après sa première ligne)',
      [tasks(task(p('T'), p())), p('Fin')],
      ['taskList(taskItem(paragraph"T" drawing))', 'paragraph"Fin"'],
    ],
    [
      'trois niveaux (encadré dans un bloc dépliant dans une citation)',
      [quote(details(callout(p('A'), p()))), p('Fin')],
      [
        'blockquote(details(detailsSummary"Titre" detailsContent(callout(paragraph"A" drawing))))',
        'paragraph"Fin"',
      ],
    ],
  ] as const)('dans %s', (_name, content, expected) => {
    const editor = open(...(content as unknown as JSONContent[]));
    expect(pointerDown(editor, emptyLine(editor))).toBe(true);
    expect(tops(editor)).toEqual(expected);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('la première ligne d’un élément de liste reste un paragraphe : le stylet y pose le curseur', () => {
    const editor = open(tasks(task(p()), task(p('B'))), p('Fin'));
    const before = editor.state.doc;
    expect(pointerDown(editor, emptyLine(editor))).toBe(false);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('une cellule vide de tableau reste une cellule', () => {
    const editor = open(table([p()], [p('B')]), p('Fin'));
    const before = editor.state.doc;
    expect(pointerDown(editor, emptyLine(editor))).toBe(false);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('sur du texte, ou avec la souris ou le doigt : rien n’est créé', () => {
    const editor = open(callout(p('Texte'), p()), p('Fin'));
    const before = editor.state.doc;
    // Dans le texte de l'encadré.
    expect(pointerDown(editor, 3)).toBe(false);
    expect(pointerDown(editor, emptyLine(editor), 'mouse')).toBe(false);
    expect(pointerDown(editor, emptyLine(editor), 'touch')).toBe(false);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('sous le dernier bloc : un dessin en fin de page, quel que soit le conteneur du dernier bloc', () => {
    const editor = open(p('A'), callout(p('Dernier')));
    // jsdom : le bas du dernier bloc est à 0, le pointeur est donc dessous.
    expect(pointerDown(editor, 1, 'pen', 40)).toBe(true);
    expect(tops(editor).at(-1)).toBe('drawing');
    expect(tops(editor).slice(0, 2)).toEqual(['paragraph"A"', 'callout(paragraph"Dernier")']);
  });
});
