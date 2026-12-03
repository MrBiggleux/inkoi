// Poignée, dépôt et déplacement d'un bloc à toute profondeur : quel bloc de la lignée est visé, où
// un bloc se pose dans une liste, et ce que devient le conteneur qu'il quitte.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginBlockDrag,
  blockChain,
  dropIndex,
  dropInList,
  marginIndex,
  removeBlock,
  shiftBlock,
} from './blockDrag';
import { documentExtensions } from './extensions';
import { afterBlock, handledIndex } from './nesting';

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
const rule: JSONContent = { type: 'horizontalRule' };

const outline = (node: PMNode): string =>
  node.isTextblock
    ? `${node.type.name}${node.textContent ? `"${node.textContent}"` : ''}`
    : node.isLeaf
      ? node.type.name
      : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;
const tops = (doc: PMNode) =>
  Array.from({ length: doc.childCount }, (_, i) => outline(doc.child(i)));

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function open(...content: JSONContent[]) {
  const editor = new Editor({
    extensions: documentExtensions('D'),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor.state;
}

/** Position du premier bloc de texte dont le texte est `text` (ou du premier nœud de ce type). */
function posOf(doc: PMNode, what: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at >= 0) return false;
    if ((node.isTextblock && node.textContent === what) || node.type.name === what) at = pos;
    return true;
  });
  if (at < 0) throw new Error(`introuvable : ${what}`);
  return at;
}

/** Lignée d'un pointeur posé dans le texte `text`, comme la rend `posAtCoords`. */
const chainIn = (doc: PMNode, text: string) =>
  blockChain(doc, { pos: posOf(doc, text) + 1, inside: -1 });
const named = (chain: { node: PMNode }[], index: number) =>
  index < 0 ? null : outline(chain[index].node);

describe('poignée : le bloc de la lignée qui la porte', () => {
  const handled = (doc: PMNode, text: string) => {
    const chain = chainIn(doc, text);
    return named(chain, handledIndex(doc, chain));
  };

  it('un bloc de la page porte sa poignée', () => {
    const { doc } = open(p('A'), p('B'));
    expect(handled(doc, 'B')).toBe('paragraph"B"');
  });

  it('encadré et citation : la première ligne est le conteneur, les suivantes ont la leur', () => {
    for (const wrap of [callout, quote]) {
      const { doc } = open(wrap(p('A'), p('B')), p('Fin'));
      expect(handled(doc, 'A')).toBe(outline(doc.child(0)));
      expect(handled(doc, 'B')).toBe('paragraph"B"');
    }
  });

  it('un premier bloc qui n’est pas du texte a sa poignée (bloc dépliant en tête d’un encadré)', () => {
    const { doc } = open(callout(details(p('A'))), p('Fin'));
    expect(handled(doc, 'Titre')).toBe(
      'details(detailsSummary"Titre" detailsContent(paragraph"A"))',
    );
    expect(handled(doc, 'A')).toBe('paragraph"A"');
  });

  it('contenu d’un bloc dépliant, colonne, cellule : chaque bloc a la sienne', () => {
    const { doc } = open(
      details(p('A'), callout(p('B'), p('C'))),
      columns([p('D')], [p('E')]),
      table([p('F'), p('G')]),
    );
    expect(handled(doc, 'A')).toBe('paragraph"A"');
    expect(handled(doc, 'B')).toBe('callout(paragraph"B" paragraph"C")');
    expect(handled(doc, 'C')).toBe('paragraph"C"');
    expect(handled(doc, 'E')).toBe('paragraph"E"');
    expect(handled(doc, 'G')).toBe('paragraph"G"');
  });

  it('élément de liste : sa première ligne est l’élément, ses autres blocs ont la leur', () => {
    const { doc } = open(tasks(task(p('A'), p('B'), tasks(task(p('C'), callout(p('D')))))));
    expect(handled(doc, 'A')).toBe(outline(doc.child(0).child(0)));
    expect(handled(doc, 'B')).toBe('paragraph"B"');
    expect(handled(doc, 'C')).toBe('taskItem(paragraph"C" callout(paragraph"D"))');
    expect(handled(doc, 'D')).toBe('callout(paragraph"D")');
  });

  it('bloc sans texte sous le pointeur (séparateur dans un encadré)', () => {
    const { doc } = open(callout(p('A'), rule), p('Fin'));
    const chain = blockChain(doc, { pos: 0, inside: posOf(doc, 'horizontalRule') });
    expect(named(chain, handledIndex(doc, chain))).toBe('horizontalRule');
  });
});

describe('dépôt et marge : le bloc de la lignée qui est visé', () => {
  it('on dépose à côté de la première ligne d’un encadré, dans l’encadré', () => {
    const { doc } = open(callout(p('A'), p('B')), p('Fin'));
    const chain = chainIn(doc, 'A');
    expect(named(chain, dropIndex(doc, chain))).toBe('paragraph"A"');
    // Pointeur hors du paragraphe : le niveau du dessus, l'encadré.
    expect(named(chain, dropIndex(doc, chain, 1))).toBe('callout(paragraph"A" paragraph"B")');
  });

  it('dans une liste, on dépose par rapport à l’élément, à tout niveau', () => {
    const { doc } = open(callout(tasks(task(p('A'), tasks(task(p('B')))))));
    const chain = chainIn(doc, 'B');
    expect(named(chain, dropIndex(doc, chain))).toBe('taskItem(paragraph"B")');
  });

  it('depuis la marge de la page : l’élément de liste, sinon le bloc entier de la page', () => {
    const { doc } = open(
      callout(p('A'), details(p('B'))),
      tasks(task(p('C'), tasks(task(p('D'))))),
      columns([callout(p('E'))], [p('F')]),
    );
    const from = (text: string) => {
      const chain = chainIn(doc, text);
      return named(chain, marginIndex(doc, chain));
    };
    expect(from('B')).toBe(outline(doc.child(0)));
    expect(from('D')).toBe('taskItem(paragraph"D")');
    expect(from('E')).toBe('callout(paragraph"E")');
  });
});

describe('dropInList : un bloc qui ne devient pas un élément reste près du pointeur', () => {
  const separator = (doc: PMNode) => doc.type.schema.nodes.horizontalRule.create();

  it('sous un élément : à la fin de son contenu', () => {
    const state = open(tasks(task(p('A')), task(p('B'))), p('Fin'));
    const item = posOf(state.doc, 'A') - 1;
    const at = dropInList(state.doc, item, true);
    const tr = state.tr.insert(at, separator(state.doc));
    expect(tops(tr.doc)[0]).toBe(
      'taskList(taskItem(paragraph"A" horizontalRule) taskItem(paragraph"B"))',
    );
  });

  it('au-dessus d’un élément : à la fin de l’élément d’avant', () => {
    const state = open(tasks(task(p('A')), task(p('B'))), p('Fin'));
    const item = posOf(state.doc, 'B') - 1;
    const at = dropInList(state.doc, item, false);
    const tr = state.tr.insert(at, separator(state.doc));
    expect(tops(tr.doc)[0]).toBe(
      'taskList(taskItem(paragraph"A" horizontalRule) taskItem(paragraph"B"))',
    );
  });

  it('au-dessus du premier élément : avant la liste, dans son conteneur', () => {
    const state = open(callout(p('E'), tasks(task(p('A')))), p('Fin'));
    const item = posOf(state.doc, 'A') - 1;
    const at = dropInList(state.doc, item, false);
    const tr = state.tr.insert(at, separator(state.doc));
    expect(tops(tr.doc)[0]).toBe(
      'callout(paragraph"E" horizontalRule taskList(taskItem(paragraph"A")))',
    );
  });
});

describe('removeBlock : un bloc retiré n’emporte pas son conteneur', () => {
  const remove = (state: ReturnType<typeof open>, text: string) => {
    const pos = posOf(state.doc, text);
    return removeBlock(state.tr, pos, pos + state.doc.nodeAt(pos)!.nodeSize).doc;
  };

  it('dernier bloc d’un encadré, d’un bloc dépliant, d’une colonne, d’une cellule : un paragraphe vide', () => {
    expect(tops(remove(open(callout(p('A')), p('Fin')), 'A'))[0]).toBe('callout(paragraph)');
    expect(tops(remove(open(details(p('A')), p('Fin')), 'A'))[0]).toBe(
      'details(detailsSummary"Titre" detailsContent(paragraph))',
    );
    expect(tops(remove(open(columns([p('A')], [p('B')]), p('Fin')), 'A'))[0]).toBe(
      'columns(column(paragraph) column(paragraph"B"))',
    );
    expect(tops(remove(open(table([p('A')], [p('B')]), p('Fin')), 'A'))[0]).toBe(
      'table(tableRow(tableCell(paragraph) tableCell(paragraph"B")))',
    );
  });

  it('un bloc parmi d’autres : seulement lui', () => {
    expect(tops(remove(open(callout(p('A'), p('B')), p('Fin')), 'A'))[0]).toBe(
      'callout(paragraph"B")',
    );
  });

  /** Retire l'élément de liste dont la première ligne est `text`. */
  const removeItem = (state: ReturnType<typeof open>, text: string) => {
    const item = posOf(state.doc, text) - 1;
    return removeBlock(state.tr, item, item + state.doc.nodeAt(item)!.nodeSize).doc;
  };

  it('dernier élément d’une liste : la liste part avec lui', () => {
    expect(tops(removeItem(open(callout(p('E'), tasks(task(p('A')))), p('Fin')), 'A'))[0]).toBe(
      'callout(paragraph"E")',
    );
    expect(tops(removeItem(open(p('Début'), tasks(task(p('A'))), p('Fin')), 'A'))).toEqual([
      'paragraph"Début"',
      'paragraph"Fin"',
    ]);
  });

  it('seul élément d’une liste seule dans un encadré ou un bloc dépliant : le conteneur reste, avec une ligne vide', () => {
    // Avant : l'encadré partait avec la liste.
    expect(tops(removeItem(open(p('Début'), callout(tasks(task(p('A')))), p('Fin')), 'A'))).toEqual(
      ['paragraph"Début"', 'callout(paragraph)', 'paragraph"Fin"'],
    );
    expect(tops(removeItem(open(details(tasks(task(p('A')))), p('Fin')), 'A'))[0]).toBe(
      'details(detailsSummary"Titre" detailsContent(paragraph))',
    );
    expect(tops(removeItem(open(columns([tasks(task(p('A')))], [p('B')]), p('Fin')), 'A'))[0]).toBe(
      'columns(column(paragraph) column(paragraph"B"))',
    );
  });

  it('seul élément d’une sous-liste : la sous-liste part, l’élément parent reste', () => {
    const doc = removeItem(open(tasks(task(p('T'), tasks(task(p('A'))))), p('Fin')), 'A');
    expect(tops(doc)[0]).toBe('taskList(taskItem(paragraph"T"))');
    expect(() => doc.check()).not.toThrow();
  });
});

describe('shiftBlock : monter et descendre, et sortir par le bord du conteneur', () => {
  const shift = (state: ReturnType<typeof open>, text: string, direction: -1 | 1) => {
    const tr = state.tr;
    const at = shiftBlock(tr, posOf(state.doc, text), direction);
    return { moved: at !== null, at, doc: tr.doc };
  };

  it('parmi ses voisins, dans son conteneur', () => {
    const { doc, at } = shift(open(callout(p('A'), p('B'), p('C')), p('Fin')), 'B', 1);
    expect(tops(doc)[0]).toBe('callout(paragraph"A" paragraph"C" paragraph"B")');
    expect(doc.nodeAt(at!)?.textContent).toBe('B');
    expect(tops(shift(open(callout(p('A'), p('B'), p('C')), p('Fin')), 'B', -1).doc)[0]).toBe(
      'callout(paragraph"B" paragraph"A" paragraph"C")',
    );
  });

  it('au bord d’un encadré : juste avant ou juste après lui', () => {
    const down = shift(open(p('Début'), callout(p('A'), p('B')), p('Fin')), 'B', 1);
    expect(tops(down.doc)).toEqual([
      'paragraph"Début"',
      'callout(paragraph"A")',
      'paragraph"B"',
      'paragraph"Fin"',
    ]);
    expect(down.doc.nodeAt(down.at!)?.textContent).toBe('B');
    const up = shift(open(p('Début'), callout(p('A'), p('B')), p('Fin')), 'A', -1);
    expect(tops(up.doc)).toEqual([
      'paragraph"Début"',
      'paragraph"A"',
      'callout(paragraph"B")',
      'paragraph"Fin"',
    ]);
  });

  it('au bord du contenu d’un bloc dépliant : hors du bloc dépliant, d’un niveau seulement', () => {
    const { doc } = shift(open(callout(p('E'), details(p('A'))), p('Fin')), 'A', 1);
    expect(tops(doc)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph)) paragraph"A")',
      'paragraph"Fin"',
    ]);
  });

  it('second bloc d’un élément de liste : il ne passe pas devant le premier paragraphe', () => {
    const state = open(tasks(task(p('A'), callout(p('B')))), p('Fin'));
    const tr = state.tr;
    expect(shiftBlock(tr, posOf(state.doc, 'callout'), -1)).toBeNull();
    expect(tr.docChanged).toBe(false);
  });

  it('dernier bloc d’un élément au milieu d’une liste : il descend dans l’élément suivant, sous sa première ligne', () => {
    // Avant : il sautait après toute la liste.
    const list = () =>
      open(tasks(task(p('A'), callout(p('X'))), task(p('B'), p('Suite')), task(p('C'))), p('Fin'));
    const down = shift(list(), 'callout', 1);
    expect(tops(down.doc)).toEqual([
      'taskList(taskItem(paragraph"A") taskItem(paragraph"B" callout(paragraph"X") paragraph"Suite") taskItem(paragraph"C"))',
      'paragraph"Fin"',
    ]);
    expect(down.doc.nodeAt(down.at!)?.type.name).toBe('callout');
    expect(() => down.doc.check()).not.toThrow();
  });

  it('deuxième ligne d’un élément, vers le haut : à la fin de l’élément d’avant (le chemin inverse)', () => {
    const state = open(
      tasks(task(p('A')), task(p('B'), callout(p('X')), p('Suite')), task(p('C'))),
      p('Fin'),
    );
    const up = shift(state, 'callout', -1);
    expect(tops(up.doc)[0]).toBe(
      'taskList(taskItem(paragraph"A" callout(paragraph"X")) taskItem(paragraph"B" paragraph"Suite") taskItem(paragraph"C"))',
    );
    expect(up.doc.nodeAt(up.at!)?.type.name).toBe('callout');
    // Et retour : la descente le remet sous la première ligne de « B ».
    const tr = state.tr;
    const first = shiftBlock(tr, posOf(state.doc, 'callout'), -1)!;
    shiftBlock(tr, first, 1);
    expect(tr.doc.eq(state.doc)).toBe(true);
  });

  it('dernier bloc du dernier élément : il sort après la liste, dans le conteneur de la liste', () => {
    const { doc } = shift(
      open(callout(tasks(task(p('A')), task(p('B'), quote(p('X'))))), p('Fin')),
      'blockquote',
      1,
    );
    expect(tops(doc)[0]).toBe(
      'callout(taskList(taskItem(paragraph"A") taskItem(paragraph"B")) blockquote(paragraph"X"))',
    );
  });

  it('bord de la page, d’une colonne, d’une cellule : rien ne bouge', () => {
    expect(shift(open(p('A'), p('B')), 'A', -1).moved).toBe(false);
    expect(shift(open(columns([p('A')], [p('B')]), p('Fin')), 'A', 1).moved).toBe(false);
    expect(shift(open(table([p('A')], [p('B')]), p('Fin')), 'A', -1).moved).toBe(false);
  });

  it('le document reste valide après chaque déplacement', () => {
    const state = open(callout(p('E'), details(p('A'), callout(p('B')))), p('Fin'));
    for (const text of ['A', 'B', 'E'])
      for (const direction of [-1, 1] as const) {
        const tr = state.tr;
        shiftBlock(tr, posOf(state.doc, text), direction);
        expect(() => tr.doc.check()).not.toThrow();
      }
  });
});

describe('afterBlock : la suite d’un bloc se pose dans son conteneur', () => {
  const next = (state: ReturnType<typeof open>, text: string) => {
    const at = afterBlock(state.doc, posOf(state.doc, text) + 1);
    return tops(state.tr.insert(at, state.schema.nodes.horizontalRule.create()).doc);
  };

  it('après le bloc du curseur, dans l’encadré, le bloc dépliant ou l’élément de liste', () => {
    expect(next(open(callout(p('A'), p('B')), p('Fin')), 'A')[0]).toBe(
      'callout(paragraph"A" horizontalRule paragraph"B")',
    );
    expect(next(open(callout(details(p('A'))), p('Fin')), 'A')[0]).toBe(
      'callout(details(detailsSummary"Titre" detailsContent(paragraph"A" horizontalRule)))',
    );
    expect(next(open(tasks(task(p('A')), task(p('B'))), p('Fin')), 'A')[0]).toBe(
      'taskList(taskItem(paragraph"A" horizontalRule) taskItem(paragraph"B"))',
    );
  });

  it('bloc sélectionné (carte, séparateur) dans un conteneur : juste après lui, dans le conteneur', () => {
    // La fin d'une sélection de nœud est entre deux blocs. Avant : la suite sortait de l'encadré.
    const after = (state: ReturnType<typeof open>) => {
      const rule = posOf(state.doc, 'horizontalRule');
      const selection = NodeSelection.create(state.doc, rule);
      const at = afterBlock(state.doc, selection.to);
      return tops(state.tr.insert(at, state.schema.nodes.codeBlock.create()).doc);
    };
    expect(after(open(callout(p('A'), rule, p('B')), p('Fin')))[0]).toBe(
      'callout(paragraph"A" horizontalRule codeBlock paragraph"B")',
    );
    expect(after(open(tasks(task(p('A'), rule), task(p('B'))), p('Fin')))[0]).toBe(
      'taskList(taskItem(paragraph"A" horizontalRule codeBlock) taskItem(paragraph"B"))',
    );
    expect(after(open(callout(details(p('A'), rule)), p('Fin')))[0]).toBe(
      'callout(details(detailsSummary"Titre" detailsContent(paragraph"A" horizontalRule codeBlock)))',
    );
    expect(after(open(p('A'), rule, p('Fin')))).toEqual([
      'paragraph"A"',
      'horizontalRule',
      'codeBlock',
      'paragraph"Fin"',
    ]);
  });

  it('depuis le titre d’un bloc dépliant : après le bloc dépliant', () => {
    expect(next(open(callout(details(p('A')), p('B')), p('Fin')), 'Titre')[0]).toBe(
      'callout(details(detailsSummary"Titre" detailsContent(paragraph"A")) horizontalRule paragraph"B")',
    );
  });
});

// --- Le geste entier ----------------------------------------------------------------------------

describe('glisser-déposer : le geste, de la poignée au dépôt', () => {
  // jsdom ne met rien en page : chaque bloc a la même boîte (100 à 140 px de haut), et
  // `posAtCoords` rend la position que l'essai désigne. Le reste est le vrai chemin : `blockAt`,
  // `dropTarget`, la conversion du bloc (`fitNode`) et `moveBlock`.
  const box = {
    top: 100,
    bottom: 140,
    left: 50,
    right: 650,
    width: 600,
    height: 40,
    x: 50,
    y: 100,
  };
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      ...box,
      toJSON: () => box,
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const pointer = (type: string, y: number, keys: MouseEventInit = {}) =>
    new MouseEvent(type, { clientX: 300, clientY: y, bubbles: true, cancelable: true, ...keys });

  const unmounts: (() => void)[] = [];
  afterEach(() => unmounts.splice(0).forEach((unmount) => unmount()));

  /**
   * Éditeur monté dans React, comme dans la page : un encadré est une vue React, et sans elle son
   * contenu n'a pas de DOM (la poignée et le dépôt ne trouveraient aucun bloc dedans).
   */
  async function editorOf(...content: JSONContent[]) {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: { type: 'doc', content },
    });
    editors.push(editor);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    unmounts.push(() => {
      act(() => root.unmount());
      host.remove();
    });
    await act(async () => root.render(createElement(EditorContent, { editor })));
    for (let i = 0; i < 40 && !editor.isInitialized; i++)
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    return editor;
  }

  /**
   * Prend le bloc `source` par sa poignée, le traîne sur le texte `over` (moitié haute ou basse de
   * son bloc) et le lâche. Rend ce que le geste déclare : glissé ou non.
   */
  function drag(
    editor: Editor,
    source: number,
    over: string,
    half: 'haut' | 'bas',
    keys: MouseEventInit = {},
    end: 'pointerup' | 'Escape' = 'pointerup',
  ) {
    const { view } = editor;
    const node = view.state.doc.nodeAt(source)!;
    const dom = view.nodeDOM(source) as HTMLElement;
    vi.spyOn(view, 'posAtCoords').mockReturnValue({
      pos: posOf(view.state.doc, over) + 1,
      inside: -1,
    });
    const y = half === 'haut' ? 105 : 135;
    let dragged: boolean | null = null;
    beginBlockDrag(
      view,
      { pos: source, node, dom },
      pointer('pointerdown', 300) as PointerEvent,
      (d) => {
        dragged = d;
      },
    );
    window.dispatchEvent(pointer('pointermove', y, keys));
    if (end === 'Escape')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else window.dispatchEvent(pointer('pointerup', y, keys));
    return dragged;
  }
  /** Plan de la page, sans la ligne vide que l'éditeur garde en fin de document. */
  const docOf = (editor: Editor) => {
    const all = tops(editor.state.doc);
    return all.at(-1) === 'paragraph' ? all.slice(0, -1) : all;
  };
  /** Position de l'élément de liste dont la première ligne est `text`. */
  const itemOf = (editor: Editor, text: string) => posOf(editor.state.doc, text) - 1;
  const bullets = (...texts: string[]): JSONContent => ({
    type: 'bulletList',
    content: texts.map((text) => ({ type: 'listItem', content: [p(text)] })),
  });

  it('trois niveaux : un bloc de la page déposé au fond d’un encadré dans un bloc dépliant dans un encadré', async () => {
    const editor = await editorOf(callout(p('E'), details(p('A'), quote(p('Fond')))), p('Dehors'));
    expect(drag(editor, posOf(editor.state.doc, 'Dehors'), 'Fond', 'bas')).toBe(true);
    expect(docOf(editor)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A" blockquote(paragraph"Fond" paragraph"Dehors"))))',
    ]);
    // Le bloc déposé est sélectionné, là où il est arrivé.
    expect((editor.state.selection as NodeSelection).node?.textContent).toBe('Dehors');
  });

  it('trois niveaux : un bloc du fond remonte d’un conteneur, ou sort sur la page', async () => {
    const nested = () =>
      editorOf(callout(p('E'), details(p('A'), quote(p('Fond'), p('Reste')))), p('Dehors'));
    const up = await nested();
    drag(up, posOf(up.state.doc, 'Fond'), 'A', 'haut');
    expect(docOf(up)[0]).toBe(
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"Fond" paragraph"A" blockquote(paragraph"Reste"))))',
    );
    const out = await nested();
    drag(out, posOf(out.state.doc, 'Fond'), 'Dehors', 'bas');
    expect(docOf(out)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A" blockquote(paragraph"Reste"))))',
      'paragraph"Dehors"',
      'paragraph"Fond"',
    ]);
  });

  it('un bloc lâché sur lui-même ou sur un de ses descendants : rien ne change', async () => {
    const editor = await editorOf(callout(p('E'), details(p('A'), quote(p('Fond')))), p('Dehors'));
    const before = editor.state.doc;
    // L'encadré entier, lâché sur sa propre première ligne puis au fond de lui-même.
    expect(drag(editor, 0, 'E', 'bas')).toBe(true);
    expect(editor.state.doc.eq(before)).toBe(true);
    drag(editor, 0, 'Fond', 'bas');
    expect(editor.state.doc.eq(before)).toBe(true);
    // Le bloc dépliant, lâché dans la citation qu'il contient.
    drag(editor, posOf(editor.state.doc, 'details'), 'Fond', 'haut');
    expect(editor.state.doc.eq(before)).toBe(true);
    // Un bloc lâché juste au-dessus ou juste au-dessous de lui-même.
    drag(editor, posOf(editor.state.doc, 'A'), 'A', 'haut');
    drag(editor, posOf(editor.state.doc, 'A'), 'A', 'bas');
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('copie (Alt) dans un de ses descendants : la copie y entre, l’original reste', async () => {
    const editor = await editorOf(quote(p('Q'), callout(p('Fond'))), p('Dehors'));
    drag(editor, 0, 'Fond', 'bas', { altKey: true });
    expect(docOf(editor)).toEqual([
      'blockquote(paragraph"Q" callout(paragraph"Fond" blockquote(paragraph"Q" callout(paragraph"Fond"))))',
      'paragraph"Dehors"',
    ]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('un paragraphe déposé dans une liste en devient un élément, du type de la liste', async () => {
    const editor = await editorOf(callout(tasks(task(p('A')), task(p('B')))), p('Dehors'));
    drag(editor, posOf(editor.state.doc, 'Dehors'), 'A', 'bas');
    expect(docOf(editor)).toEqual([
      'callout(taskList(taskItem(paragraph"A") taskItem(paragraph"Dehors") taskItem(paragraph"B")))',
    ]);
  });

  it('une puce déposée dans une liste de tâches devient une tâche, avec tout son contenu', async () => {
    const editor = await editorOf(
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('Puce'), quote(p('Q'))] }] },
      tasks(task(p('A'))),
      p('Fin'),
    );
    drag(editor, itemOf(editor, 'Puce'), 'A', 'haut');
    expect(docOf(editor)).toEqual([
      'taskList(taskItem(paragraph"Puce" blockquote(paragraph"Q")) taskItem(paragraph"A"))',
      'paragraph"Fin"',
    ]);
  });

  it('un élément sorti de sa liste vers un conteneur y arrive dans une liste du même type', async () => {
    const editor = await editorOf(tasks(task(p('A')), task(p('B'))), details(callout(p('Fond'))));
    drag(editor, itemOf(editor, 'B'), 'Fond', 'bas');
    expect(docOf(editor)).toEqual([
      'taskList(taskItem(paragraph"A"))',
      'details(detailsSummary"Titre" detailsContent(callout(paragraph"Fond" taskList(taskItem(paragraph"B")))))',
    ]);
  });

  it('un bloc qui ne peut pas devenir un élément entre dans l’élément visé, ou se pose avant la liste', async () => {
    const list = () => editorOf(callout(bullets('A', 'B')), quote(p('Q')), p('Fin'));
    const into = await list();
    drag(into, posOf(into.state.doc, 'blockquote'), 'A', 'bas');
    expect(docOf(into)[0]).toBe(
      'callout(bulletList(listItem(paragraph"A" blockquote(paragraph"Q")) listItem(paragraph"B")))',
    );
    const before = await list();
    drag(before, posOf(before.state.doc, 'blockquote'), 'A', 'haut');
    expect(docOf(before)[0]).toBe(
      'callout(blockquote(paragraph"Q") bulletList(listItem(paragraph"A") listItem(paragraph"B")))',
    );
  });

  it('le seul élément d’une liste seule dans un encadré : l’encadré garde une ligne vide', async () => {
    const editor = await editorOf(callout(tasks(task(p('A')))), p('Fin'));
    drag(editor, itemOf(editor, 'A'), 'Fin', 'bas');
    expect(docOf(editor)).toEqual([
      'callout(paragraph)',
      'paragraph"Fin"',
      'taskList(taskItem(paragraph"A"))',
    ]);
  });

  it('sur le titre d’un bloc dépliant : à côté du bloc dépliant, jamais dans son titre', async () => {
    const editor = await editorOf(callout(details(p('A'))), p('Dehors'));
    drag(editor, posOf(editor.state.doc, 'Dehors'), 'Titre', 'bas');
    expect(docOf(editor)).toEqual([
      'callout(details(detailsSummary"Titre" detailsContent(paragraph"A")) paragraph"Dehors")',
    ]);
  });

  it('Échap pendant le glisser, ou un appui sans déplacement : rien ne bouge', async () => {
    const editor = await editorOf(callout(p('E')), p('Dehors'));
    const before = editor.state.doc;
    expect(drag(editor, posOf(before, 'Dehors'), 'E', 'bas', {}, 'Escape')).toBe(true);
    expect(editor.state.doc.eq(before)).toBe(true);
    // Un simple clic : pas de glisser (la poignée ouvre alors son menu).
    let dragged: boolean | null = null;
    const source = posOf(before, 'Dehors');
    beginBlockDrag(
      editor.view,
      {
        pos: source,
        node: before.nodeAt(source)!,
        dom: editor.view.nodeDOM(source) as HTMLElement,
      },
      pointer('pointerdown', 300) as PointerEvent,
      (d) => {
        dragged = d;
      },
    );
    window.dispatchEvent(pointer('pointerup', 301));
    expect(dragged).toBe(false);
    expect(editor.state.doc.eq(before)).toBe(true);
  });
});
