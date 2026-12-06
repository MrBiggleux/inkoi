// Un bloc déplacé sur un appareil garde ce qui s'y tape au même moment sur un autre (#592).
import { Editor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  blockPos,
  bullets,
  callout,
  cursorIn,
  devices,
  editorOn,
  exchange,
  item,
  outline,
  p,
  press,
  quote,
  sync,
  typeIn,
} from '@/test/twoDevices';
import { moveBlock, shiftBlock } from './blockDrag';
import { NESTED_TRANSFORMS, TRANSFORMS } from './blockTransforms';
import { earliestOf, headsOf, MOVES, type MoveEntry } from './blockMoves';
import { DocAttrsSync, FRAGMENT, normalizePm, yDocToJson } from './collab';
import { documentExtensions } from './extensions';

/** Les deux appareils affichent `merged`, valide, et le JSON du cœur est celui de l'éditeur. */
function expectBoth(devs: { a: Y.Doc; b: Y.Doc; ea: Editor; eb: Editor }, merged: string) {
  for (const [doc, editor] of [
    [devs.a, devs.ea],
    [devs.b, devs.eb],
  ] as const) {
    expect(outline(editor.state.doc)).toBe(merged);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(editor.getJSON()));
  }
}

const entries = (doc: Y.Doc) => Object.values(doc.getMap<MoveEntry>(MOVES).toJSON());

/** Dépose le bloc `text` à `pos` (le geste de la poignée, sans les coordonnées du pointeur). */
function drop(editor: Editor, text: string, pos: number, wrapIn?: string) {
  const from = blockPos(editor, text);
  const node = editor.state.doc.nodeAt(from)!;
  const fitted = wrapIn ? editor.schema.nodes[wrapIn].createAndFill(null, node)! : node;
  const line = { top: 0, left: 0, width: 0 };
  expect(moveBlock(editor.view, { pos: from, node }, { pos, node: fitted, line }, false)).toBe(
    true,
  );
}

/** Monte ou descend le bloc `text`, comme les flèches de la poignée. */
function shift(editor: Editor, text: string, direction: -1 | 1) {
  const { tr } = editor.state;
  const at = shiftBlock(tr, blockPos(editor, text), direction);
  expect(at).not.toBeNull();
  editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at!)));
}

function transform(editor: Editor, text: string, id: string, list = TRANSFORMS) {
  cursorIn(editor, text);
  list.find((entry) => entry.id === id)!.run(editor, blockPos(editor, text));
}

describe('bloc déplacé ici, modifié là-bas : la frappe suit le bloc', () => {
  it('Tab ici, une frappe là-bas dans le même paragraphe : « Texte modifié » est dans l’encadré des deux côtés', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    typeIn(devs.eb, 'Texte', ' modifié');
    // Un passage pour recevoir le déplacement, un pour rendre la frappe reportée.
    expect(sync(devs.a, devs.b)).toBe(2);
    expectBoth(devs, 'doc(callout(paragraph"Encadré" paragraph"Texte modifié") paragraph"Fin")');
    // Le déplacement est noté pour le paragraphe et pour son texte.
    expect(entries(devs.a)).toHaveLength(2);
    expect(entries(devs.b)).toEqual(entries(devs.a));
  });

  it('Maj + Tab : le paragraphe sorti de l’encadré garde la frappe', () => {
    const devs = devices(callout(p('Encadré'), p('Texte')), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab', true);
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Encadré") paragraph"Texte modifié" paragraph"Fin")');
  });

  it('glisser-déposer au premier niveau', () => {
    const devs = devices(p('Texte'), p('Milieu'), p('Fin'));
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Milieu" paragraph"Fin" paragraph"Texte modifié")');
  });

  it('glisser-déposer dans une liste : le paragraphe devenu élément garde la frappe', () => {
    const devs = devices(bullets(item(p('Un'))), p('Texte'), p('Fin'));
    const end =
      blockPos(devs.ea, 'Un') + devs.ea.state.doc.nodeAt(blockPos(devs.ea, 'Un'))!.nodeSize;
    drop(devs.ea, 'Texte', end + 1, 'listItem');
    expect(outline(devs.ea.state.doc.child(0))).toBe(
      'bulletList(listItem(paragraph"Un") listItem(paragraph"Texte"))',
    );
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(bulletList(listItem(paragraph"Un") listItem(paragraph"Texte modifié")) paragraph"Fin")',
    );
  });

  it('monter par la poignée', () => {
    const devs = devices(p('Début'), p('Texte'), p('Fin'));
    shift(devs.ea, 'Texte', -1);
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Texte modifié" paragraph"Début" paragraph"Fin")');
  });

  it('descendre par la poignée, hors de son encadré', () => {
    const devs = devices(callout(p('Encadré'), p('Texte')), p('Fin'));
    shift(devs.ea, 'Texte', 1);
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Encadré") paragraph"Texte modifié" paragraph"Fin")');
  });

  it('« Transformer » en titre', () => {
    const devs = devices(p('Début'), p('Texte'), p('Fin'));
    transform(devs.ea, 'Texte', 'heading2');
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Début" heading"Texte modifié" paragraph"Fin")');
  });

  it('« Transformer » en liste, puis en encadré', () => {
    const devs = devices(p('Début'), p('Texte'), p('Fin'), p('Bas'));
    transform(devs.ea, 'Texte', 'bulletList');
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(paragraph"Début" bulletList(listItem(paragraph"Texte modifié")) paragraph"Fin" paragraph"Bas")',
    );
    transform(devs.eb, 'Fin', 'callout');
    typeIn(devs.ea, 'Fin', ' de page');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(paragraph"Début" bulletList(listItem(paragraph"Texte modifié")) callout(paragraph"Fin de page") paragraph"Bas")',
    );
  });

  it('« Transformer » un bloc imbriqué, sur place', () => {
    const devs = devices(quote(p('Citation'), p('Texte')), p('Fin'));
    transform(devs.ea, 'Texte', 'heading1', NESTED_TRANSFORMS);
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(blockquote(paragraph"Citation" heading"Texte modifié") paragraph"Fin")');
  });

  it('un déplacement annulé (Ctrl+Z) garde la frappe faite entre-temps dans le bloc déplacé', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    // Le déplacement est une étape d'annulation à lui seul (dans l'application, le temps y pourvoit).
    yUndoPluginKey.getState(devs.ea.state)!.undoManager.stopCapturing();
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    sync(devs.a, devs.b);
    typeIn(devs.eb, 'Texte', ' modifié');
    devs.ea.commands.undo();
    expect(outline(devs.ea.state.doc)).toBe(
      'doc(callout(paragraph"Encadré") paragraph"Texte" paragraph"Fin")',
    );
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Encadré") paragraph"Texte modifié" paragraph"Fin")');
  });

  it('un bloc déplacé deux fois avant l’échange : la frappe arrive dans le dernier', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    shift(devs.ea, 'Texte', -1);
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Texte modifié" paragraph"Encadré") paragraph"Fin")');
  });

  it('une frappe au milieu du texte, en gras : à sa place et en gras dans le bloc déplacé', () => {
    const devs = devices(callout(p('Encadré')), p('Texte long'), p('Fin'));
    cursorIn(devs.ea, 'Texte long');
    press(devs.ea, 'Tab');
    const at = blockPos(devs.eb, 'Texte long') + 1 + 'Texte'.length;
    devs.eb
      .chain()
      .insertContentAt(at, { type: 'text', text: ' très', marks: [{ type: 'bold' }] })
      .run();
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Encadré" paragraph"Texte très long") paragraph"Fin")');
    // Les caractères tapés gardent leur gras. L'espace d'avant, qui existait déjà et que la frappe
    // a seulement mis en gras, ne l'est pas dans le bloc déplacé : une mise en forme ne se reporte pas.
    const moved = devs.ea.state.doc.child(0).child(1);
    expect(moved.toJSON().content).toEqual([
      { type: 'text', text: 'Texte ' },
      { type: 'text', text: 'très', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' long' },
    ]);
  });

  it('une frappe dans un paragraphe vide déplacé', () => {
    const devs = devices(callout(p('Encadré')), p(), p('Fin'));
    devs.ea.commands.setTextSelection(devs.ea.state.doc.child(0).nodeSize + 1);
    press(devs.ea, 'Tab');
    expect(outline(devs.ea.state.doc.child(0))).toBe('callout(paragraph"Encadré" paragraph)');
    devs.eb.commands.insertContentAt(devs.eb.state.doc.child(0).nodeSize + 1, 'Neuf');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Encadré" paragraph"Neuf") paragraph"Fin")');
  });
});

describe('frappe des deux côtés', () => {
  it('l’appareil qui déplace tape aussi dans le bloc : les deux frappes sont gardées', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    typeIn(devs.ea, 'Texte', ' ici');
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    const moved = devs.ea.state.doc.child(0).child(1).textContent;
    expect(moved.startsWith('Texte')).toBe(true);
    expect(moved).toContain(' ici');
    expect(moved).toContain(' modifié');
    expect(moved).toHaveLength('Texte ici modifié'.length);
    expectBoth(devs, `doc(callout(paragraph"Encadré" paragraph"${moved}") paragraph"Fin")`);
  });

  it('une frappe faite avant le déplacement sur l’appareil qui déplace n’est pas doublée', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    typeIn(devs.ea, 'Texte', ' ici');
    cursorIn(devs.ea, 'Texte ici');
    press(devs.ea, 'Tab');
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    const moved = devs.ea.state.doc.child(0).child(1).textContent;
    expect([...moved].sort().join('')).toBe([...'Texte ici modifié'].sort().join(''));
    expectBoth(devs, `doc(callout(paragraph"Encadré" paragraph"${moved}") paragraph"Fin")`);
  });

  it('une frappe que l’appareil qui déplace connaissait déjà n’est pas reportée une seconde fois', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    typeIn(devs.eb, 'Texte', ' connu');
    sync(devs.a, devs.b);
    cursorIn(devs.ea, 'Texte connu');
    press(devs.ea, 'Tab');
    typeIn(devs.eb, 'Texte connu', ' modifié');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(callout(paragraph"Encadré" paragraph"Texte connu modifié") paragraph"Fin")',
    );
  });

  it('du texte retiré du bloc après son déplacement ne revient pas', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    typeIn(devs.eb, 'Texte', ' en trop');
    sync(devs.a, devs.b);
    cursorIn(devs.ea, 'Texte en trop');
    press(devs.ea, 'Tab');
    const end = cursorIn(devs.ea, 'Texte en trop');
    devs.ea.commands.deleteRange({ from: end - ' en trop'.length, to: end });
    typeIn(devs.eb, 'Fin', ' de page');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Encadré" paragraph"Texte") paragraph"Fin de page")');
  });
});

describe('le même bloc déplacé des deux côtés', () => {
  it('un seul exemplaire après l’échange, avec les frappes des deux appareils', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    typeIn(devs.ea, 'Texte', ' ici');
    shift(devs.eb, 'Texte', 1);
    typeIn(devs.eb, 'Texte', ' là-bas');
    sync(devs.a, devs.b);
    expect(outline(devs.eb.state.doc)).toBe(outline(devs.ea.state.doc));
    const blocks: string[] = [];
    devs.ea.state.doc.descendants((node) => {
      if (node.isTextblock) blocks.push(node.textContent);
    });
    const copies = blocks.filter((text) => text.startsWith('Texte'));
    expect(copies).toHaveLength(1);
    expect(copies[0]).toContain(' ici');
    expect(copies[0]).toContain(' là-bas');
    expect(copies[0]).toHaveLength('Texte ici là-bas'.length);
    expect(blocks.filter((text) => !text.startsWith('Texte'))).toEqual(['Encadré', 'Fin']);
    expectBoth(devs, outline(devs.ea.state.doc));
  });

  // Le registre garde l'entrée du client Yjs le plus grand : les deux issues sont jouées.
  it.each([
    [
      1,
      2,
      'doc(paragraph"Début" bulletList(listItem(paragraph"Un")) paragraph"Fin" paragraph"Texte")',
    ],
    [
      2,
      1,
      'doc(paragraph"Début" bulletList(listItem(paragraph"Un") listItem(paragraph"Texte")) paragraph"Fin")',
    ],
  ])(
    'déposé dans une liste ici (client %i), en bas de page là-bas (client %i) : l’élément de liste laissé vide part avec l’exemplaire',
    (here, there, merged) => {
      const [a, b] = [new Y.Doc(), new Y.Doc()];
      [a.clientID, b.clientID] = [here, there];
      const [ea, eb] = [editorOn(a), editorOn(b)];
      ea.commands.setContent({
        type: 'doc',
        content: [p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin')],
      });
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      const one = blockPos(ea, 'Un');
      drop(ea, 'Texte', one + ea.state.doc.nodeAt(one)!.nodeSize + 1, 'listItem');
      drop(eb, 'Texte', eb.state.doc.content.size);
      sync(a, b);
      expectBoth({ a, b, ea, eb }, merged);
    },
  );
});

/** Deux appareils aux clients Yjs choisis : l'exemplaire gagnant est celui du plus grand. */
function pair(here: number, there: number, ...content: Parameters<typeof devices>) {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  [a.clientID, b.clientID] = [here, there];
  const [ea, eb] = [editorOn(a), editorOn(b)];
  ea.commands.setContent({ type: 'doc', content });
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  return { a, b, ea, eb };
}

/** Un seul sens : `to` reçoit ce que `from` a de plus. */
const send = (from: Y.Doc, to: Y.Doc) =>
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));

/** Les mises à jour qu'un appareil émet à partir de maintenant, une par transaction. */
function updatesOf(doc: Y.Doc): Uint8Array[] {
  const sent: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => sent.push(update));
  return sent;
}

/** Textes des blocs de texte, dans l'ordre du document. */
function texts(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isTextblock) out.push(node.textContent);
  });
  return out;
}

const copiesOf = (editor: Editor, start: string) =>
  texts(editor).filter((text) => text.startsWith(start));

// Les deux ordres d'identifiants : l'exemplaire gagnant est celui d'ici, puis celui de là-bas.
describe.each([
  [1, 2],
  [2, 1],
])(
  'le même bloc déplacé des deux côtés, clients %i et %i : le doublon est réglé à la fusion',
  (here, there) => {
    const start = () => {
      const devs = pair(here, there, p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin'));
      const one = blockPos(devs.ea, 'Un');
      drop(devs.ea, 'Texte', one + devs.ea.state.doc.nodeAt(one)!.nodeSize + 1, 'listItem');
      drop(devs.eb, 'Texte', devs.eb.state.doc.content.size);
      return devs;
    };
    const merged =
      here > there
        ? 'doc(paragraph"Début" bulletList(listItem(paragraph"Un") listItem(paragraph"Texte")) paragraph"Fin")'
        : 'doc(paragraph"Début" bulletList(listItem(paragraph"Un")) paragraph"Fin" paragraph"Texte")';

    it('chaque appareil n’affiche qu’un exemplaire dès qu’il reçoit l’autre déplacement, le même des deux côtés', () => {
      const devs = start();
      send(devs.a, devs.b);
      expect(outline(devs.eb.state.doc)).toBe(merged);
      send(devs.b, devs.a);
      expect(outline(devs.ea.state.doc)).toBe(merged);
      sync(devs.a, devs.b);
      expectBoth(devs, merged);
    });

    it('l’exemplaire resté là-bas y est supprimé avant que l’autre appareil n’ait rien reçu : le bloc est supprimé, sans doublon retiré dans son dos', () => {
      const devs = start();
      send(devs.a, devs.b);
      // L'utilisateur ne voit qu'un exemplaire : le supprimer, c'est supprimer le bloc.
      expect(copiesOf(devs.eb, 'Texte')).toHaveLength(1);
      const at = blockPos(devs.eb, 'Texte');
      devs.eb.view.dispatch(
        devs.eb.state.tr.delete(at, at + devs.eb.state.doc.nodeAt(at)!.nodeSize),
      );
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte')).toEqual([]);
      expectBoth(devs, outline(devs.ea.state.doc));
    });

    it('une frappe faite là-bas après avoir reçu l’autre déplacement reste dans le bloc', () => {
      const devs = start();
      send(devs.a, devs.b);
      typeIn(devs.eb, 'Texte', ' encore');
      typeIn(devs.ea, 'Texte', ' ici');
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte')).toHaveLength(1);
      expect(copiesOf(devs.ea, 'Texte')[0]).toContain(' encore');
      expect(copiesOf(devs.ea, 'Texte')[0]).toContain(' ici');
      expect(copiesOf(devs.ea, 'Texte')[0]).toHaveLength('Texte encore ici'.length);
      expectBoth(devs, outline(devs.ea.state.doc));
    });

    it('le bloc déplacé de nouveau là-bas après avoir reçu l’autre déplacement : toujours un seul exemplaire', () => {
      const devs = start();
      send(devs.a, devs.b);
      drop(devs.eb, 'Texte', 0);
      typeIn(devs.ea, 'Texte', ' ici');
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte')).toEqual(['Texte ici']);
      expect(texts(devs.ea)[0]).toBe('Texte ici');
      expectBoth(devs, outline(devs.ea.state.doc));
    });

    it('une frappe faite de chaque côté avant de déplacer, et une après : aucune n’est perdue', () => {
      const devs = pair(here, there, p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin'));
      typeIn(devs.ea, 'Texte', ' avant-ici');
      const one = blockPos(devs.ea, 'Un');
      drop(
        devs.ea,
        'Texte avant-ici',
        one + devs.ea.state.doc.nodeAt(one)!.nodeSize + 1,
        'listItem',
      );
      typeIn(devs.ea, 'Texte avant-ici', ' après-ici');
      typeIn(devs.eb, 'Texte', ' avant-là');
      drop(devs.eb, 'Texte avant-là', devs.eb.state.doc.content.size);
      typeIn(devs.eb, 'Texte avant-là', ' après-là');
      sync(devs.a, devs.b);
      const copies = copiesOf(devs.ea, 'Texte');
      expect(copies).toHaveLength(1);
      for (const typed of ['avant-ici', 'après-ici', 'avant-là', 'après-là'])
        expect(copies[0].split(typed)).toHaveLength(2);
      expectBoth(devs, outline(devs.ea.state.doc));
    });

    it('un troisième appareil tape dans l’exemplaire qui perdra avant de connaître l’autre : sa frappe rejoint le gagnant', () => {
      const devs = start();
      const c = new Y.Doc();
      c.clientID = 3;
      const ec = editorOn(c);
      // Le troisième reçoit le déplacement de celui qui perdra, et tape dans son exemplaire.
      const [loser, winner] = here > there ? [devs.b, devs.a] : [devs.a, devs.b];
      Y.applyUpdate(c, Y.encodeStateAsUpdate(loser));
      typeIn(ec, 'Texte', ' du troisième');
      send(winner, c);
      expect(copiesOf(ec, 'Texte')).toEqual(['Texte du troisième']);
      sync(devs.a, devs.b);
      sync(devs.a, c);
      sync(devs.b, c);
      sync(devs.a, devs.b);
      expect(outline(ec.state.doc)).toBe(merged.replace('"Texte"', '"Texte du troisième"'));
      expectBoth(devs, outline(ec.state.doc));
    });

    it.each([
      ['le déplacement gagnant reçu d’abord', false],
      ['les deux déplacements reçus ensemble', true],
    ])(
      'une frappe du troisième appareil que seul le perdant connaissait, %s : il ne la reporte qu’une fois',
      (_, together) => {
        const devs = pair(here, there, p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin'));
        const c = new Y.Doc();
        c.clientID = 3;
        const ec = editorOn(c);
        Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
        typeIn(ec, 'Texte', ' du troisième');
        // Seul l'appareil qui perdra reçoit la frappe avant de déplacer : son exemplaire la porte.
        const [loser, winner] = here > there ? [devs.b, devs.a] : [devs.a, devs.b];
        send(c, loser);
        const typed = 'Texte du troisième';
        const one = blockPos(devs.ea, 'Un');
        drop(
          devs.ea,
          loser === devs.a ? typed : 'Texte',
          one + devs.ea.state.doc.nodeAt(one)!.nodeSize + 1,
          'listItem',
        );
        drop(devs.eb, loser === devs.b ? typed : 'Texte', devs.eb.state.doc.content.size);
        const news = (from: Y.Doc) => Y.encodeStateAsUpdate(from, Y.encodeStateVector(c));
        if (together) Y.applyUpdate(c, Y.mergeUpdates([news(winner), news(loser)]));
        else {
          // À l'arrivée du gagnant, l'auteur reporte sa frappe depuis l'ancien bloc ; quand le
          // perdant arrive avec sa copie de la frappe, il n'a plus rien à y reprendre.
          send(winner, c);
          expect(copiesOf(ec, 'Texte')).toEqual([typed]);
          send(loser, c);
        }
        expect(copiesOf(ec, 'Texte')).toEqual([typed]);
        sync(devs.a, c);
        sync(devs.b, c);
        sync(devs.a, devs.b);
        expect(outline(ec.state.doc)).toBe(merged.replace('"Texte"', `"${typed}"`));
        expectBoth(devs, outline(ec.state.doc));
      },
    );

    it('l’exemplaire qui perdra est déplacé de nouveau avant de connaître l’autre : les deux restent, rien n’est perdu', () => {
      const devs = start();
      const [el, ew] = here > there ? [devs.eb, devs.ea] : [devs.ea, devs.eb];
      typeIn(el, 'Texte', ' perdant');
      drop(el, 'Texte perdant', 0);
      typeIn(ew, 'Texte', ' gagnant');
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte').sort()).toEqual(['Texte gagnant', 'Texte perdant']);
      expectBoth(devs, outline(devs.ea.state.doc));
    });

    it('limite : l’exemplaire gagnant supprimé par qui n’a vu que lui, pendant que l’autre appareil réglait le doublon : la suppression l’emporte', () => {
      const devs = start();
      const [loser, winner, ew] =
        here > there ? [devs.b, devs.a, devs.ea] : [devs.a, devs.b, devs.eb];
      // L'appareil qui perdra reçoit l'autre déplacement et retire son exemplaire.
      send(winner, loser);
      // L'autre, qui n'a encore rien reçu, supprime le seul exemplaire qu'il connaît.
      const at = blockPos(ew, 'Texte');
      ew.view.dispatch(ew.state.tr.delete(at, at + ew.state.doc.nodeAt(at)!.nodeSize));
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte')).toEqual([]);
      expectBoth(devs, outline(devs.ea.state.doc));
    });

    it('limite : une frappe dans l’exemplaire perdant, reportée dans le gagnant que son auteur supprime au même moment : elle peut partir avec lui', () => {
      const devs = start();
      const [loser, winner, el, ew] =
        here > there ? [devs.b, devs.a, devs.eb, devs.ea] : [devs.a, devs.b, devs.ea, devs.eb];
      // L'appareil qui perdra tape dans son exemplaire, puis reçoit l'autre déplacement : sa
      // frappe rejoint le gagnant et son exemplaire est retiré.
      typeIn(el, 'Texte', ' tapé');
      send(winner, loser);
      expect(copiesOf(el, 'Texte')).toEqual(['Texte tapé']);
      // L'autre, qui n'a encore rien reçu, supprime le seul exemplaire qu'il connaît.
      const at = blockPos(ew, 'Texte');
      ew.view.dispatch(ew.state.tr.delete(at, at + ew.state.doc.nodeAt(at)!.nodeSize));
      sync(devs.a, devs.b);
      // Une suppression voulue n'est jamais défaite : le bloc part. La frappe reportée part avec
      // lui quand l'exemplaire gagnant est un paragraphe ; dans un élément de liste, elle reste
      // seule dans un paragraphe.
      expect(copiesOf(devs.ea, 'Texte')).toEqual([]);
      expect(texts(devs.ea)).toEqual(
        here > there ? ['Début', 'Un', ' tapé', 'Fin'] : ['Début', 'Un', 'Fin'],
      );
      expectBoth(devs, outline(devs.ea.state.doc));
    });
  },
);

// Deux voisins seuls dans leur conteneur : `y-tiptap` n'y recrée pas les blocs, il réécrit leurs
// textes sur place.
describe.each([
  [1, 2],
  [2, 1],
])('deux voisins échangés sur place, clients %i et %i', (here, there) => {
  it('échangés des deux côtés : un seul exemplaire de chacun, au lieu de textes doublés', () => {
    const devs = pair(here, there, p('Un'), p('Deux'));
    shift(devs.ea, 'Un', 1);
    shift(devs.eb, 'Un', 1);
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Deux" paragraph"Un")');
  });

  it('échangés des deux côtés après une frappe de chaque côté : les deux frappes sont gardées, une fois', () => {
    const devs = pair(here, there, p('Un'), p('Deux'));
    typeIn(devs.ea, 'Un', ' rouge');
    shift(devs.ea, 'Un rouge', 1);
    typeIn(devs.eb, 'Un', ' bleu');
    shift(devs.eb, 'Un bleu', 1);
    sync(devs.a, devs.b);
    const [first, second] = texts(devs.ea);
    expect(first).toBe('Deux');
    expect([...second].sort().join('')).toBe([...'Un rouge bleu'].sort().join(''));
    expect(second.startsWith('Un ')).toBe(true);
    expect(second).toContain(' rouge');
    expect(second).toContain(' bleu');
    expectBoth(devs, outline(devs.ea.state.doc));
  });

  it.each([
    ['le déplacement gagnant reçu d’abord', false],
    ['les deux déplacements reçus ensemble', true],
  ])(
    'échangés des deux côtés, une frappe du troisième appareil que seul le perdant connaissait, %s : il ne la reporte qu’une fois',
    (_, together) => {
      const devs = pair(here, there, p('Un'), p('Deux'));
      const c = new Y.Doc();
      c.clientID = 3;
      const ec = editorOn(c);
      Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
      typeIn(ec, 'Un', ' vert');
      const [loser, winner, el, ew] =
        here > there ? [devs.b, devs.a, devs.eb, devs.ea] : [devs.a, devs.b, devs.ea, devs.eb];
      send(c, loser);
      shift(el, 'Un vert', 1);
      shift(ew, 'Un', 1);
      const news = (from: Y.Doc) => Y.encodeStateAsUpdate(from, Y.encodeStateVector(c));
      if (together) Y.applyUpdate(c, Y.mergeUpdates([news(winner), news(loser)]));
      else {
        // La frappe est reportée à l'arrivée du gagnant ; la copie perdante, qui la porte aussi,
        // n'a plus rien que son auteur doive reprendre.
        send(winner, c);
        expect(texts(ec)).toEqual(['Deux', 'Un vert']);
        send(loser, c);
      }
      expect(texts(ec)).toEqual(['Deux', 'Un vert']);
      sync(devs.a, c);
      sync(devs.b, c);
      sync(devs.a, devs.b);
      expect(texts(ec)).toEqual(['Deux', 'Un vert']);
      expectBoth(devs, outline(ec.state.doc));
    },
  );

  it('échangés ici, tous deux recréés là-bas : la réécriture sur place n’est pas prise pour une frappe', () => {
    const devs = pair(here, there, callout(p('Un'), p('Deux')), p('Trois'), p('Fin'));
    shift(devs.ea, 'Un', 1);
    // Sorti de l'encadré par le haut : `y-tiptap` recrée les deux paragraphes.
    shift(devs.eb, 'Un', -1);
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Un" callout(paragraph"Deux") paragraph"Trois" paragraph"Fin")');
  });

  it('échangés ici puis l’un d’eux sorti, l’autre sorti là-bas : deux blocs différents passés par le même texte ne sont pas fondus', () => {
    const devs = pair(here, there, callout(p('Un'), p('Deux')), p('Trois'), p('Fin'));
    shift(devs.ea, 'Un', -1);
    shift(devs.eb, 'Un', 1);
    shift(devs.eb, 'Un', 1);
    sync(devs.a, devs.b);
    for (const text of texts(devs.ea)) expect(['Un', 'Deux', 'Trois', 'Fin', '']).toContain(text);
    expect(texts(devs.ea)).toContain('Deux');
    expectBoth(devs, outline(devs.ea.state.doc));
  });

  it('recréés puis échangés ici, l’un d’eux sorti là-bas : l’exemplaire réécrit depuis n’est pas fondu dans l’autre', () => {
    const devs = pair(
      here,
      there,
      callout(p('Un'), p('Deux')),
      p('Trois'),
      p('Quatre'),
      p('Cinq'),
      p('Fin'),
    );
    // « Trois » monté au-dessus de l'encadré : `y-tiptap` recrée l'encadré et ses deux blocs.
    shift(devs.ea, 'Trois', -1);
    shift(devs.ea, 'Un', 1);
    shift(devs.eb, 'Deux', 1);
    sync(devs.a, devs.b);
    // L'exemplaire de « Deux » écrit ici porte « Un » depuis l'échange : les deux restent.
    expect(texts(devs.ea).sort()).toEqual(
      ['Cinq', 'Deux', 'Deux', 'Fin', 'Quatre', 'Trois', 'Un'].sort(),
    );
    expectBoth(devs, outline(devs.ea.state.doc));
  });

  it('limite d’avant #592 : échangés ici, l’un d’eux sorti là-bas, l’autre bloc est perdu comme sur `main`', () => {
    const devs = pair(here, there, callout(p('Un'), p('Deux')), p('Fin'));
    shift(devs.ea, 'Un', 1);
    drop(devs.eb, 'Un', devs.eb.state.doc.content.size);
    sync(devs.a, devs.b);
    // « Deux », recopié par l'échange dans le paragraphe que l'autre appareil a retiré, s'y perd.
    expectBoth(devs, 'doc(callout(paragraph"Un") paragraph"Fin" paragraph"Un")');
  });
});

// Seconde relecture de #592 : un appareil règle le doublon avec ce qu'il connaît et retire
// l'exemplaire perdant ; l'autre, qui en sait plus (un déplacement de plus), doute. Son doute
// n'annule pas le retrait : ce que l'exemplaire retiré portait de lui est reporté, ou reposé.
describe.each([
  [1, 2],
  [2, 1],
  [2, 3],
  [3, 2],
])('doublon réglé par un appareil qui en savait moins, clients %i et %i', (here, there) => {
  it.each([
    ['avant', true],
    ['après', false],
  ])(
    'une frappe faite ici %s l’envoi, puis le gagnant ressorti de sa liste là-bas : elle rejoint le bloc',
    (_, early) => {
      const devs = pair(here, there, p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin'));
      drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
      const one = blockPos(devs.eb, 'Un');
      drop(devs.eb, 'Texte', one + devs.eb.state.doc.nodeAt(one)!.nodeSize + 1, 'listItem');
      if (early) typeIn(devs.ea, 'Texte', ' ici');
      // Là-bas, le doublon est réglé sans rien savoir de la suite.
      send(devs.a, devs.b);
      expect(copiesOf(devs.eb, 'Texte')).toHaveLength(1);
      if (!early) typeIn(devs.ea, 'Texte', ' ici');
      // Le paragraphe ressort de son élément de liste : son texte est réécrit ailleurs.
      drop(devs.eb, copiesOf(devs.eb, 'Texte')[0], 0);
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte')).toEqual(['Texte ici']);
      expect(texts(devs.ea).filter((text) => text)).toEqual(['Texte ici', 'Début', 'Un', 'Fin']);
      expectBoth(devs, outline(devs.ea.state.doc));
    },
  );

  it('l’exemplaire perdant échangé avec son voisin avant d’apprendre son retrait : le voisin est reposé, rien n’est perdu', () => {
    const devs = pair(here, there, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    cursorIn(devs.eb, 'Texte');
    press(devs.eb, 'Tab');
    // Ici, le doublon est réglé avec ce seul déplacement.
    send(devs.b, devs.a);
    expect(copiesOf(devs.ea, 'Texte')).toHaveLength(1);
    // Là-bas, sans avoir rien reçu : les deux paragraphes de l'encadré échangent leurs textes sur
    // place, et l'élément de l'exemplaire porte maintenant « Encadré ».
    shift(devs.eb, 'Texte', -1);
    send(devs.a, devs.b);
    expect(texts(devs.eb)).toContain('Encadré');
    sync(devs.a, devs.b);
    // L'exemplaire d'ici gagne : celui de là-bas, retiré ici, revient là-bas avec le voisin qu'il
    // portait (le doublon reste). Il perd : c'est le sien qui est retiré, sans rien emporter.
    expectBoth(
      devs,
      here > there
        ? 'doc(callout(paragraph"Texte" paragraph"Encadré") paragraph"Milieu" paragraph"Fin" paragraph"Texte")'
        : 'doc(callout(paragraph"Texte" paragraph"Encadré") paragraph"Milieu" paragraph"Fin")',
    );
  });

  // Le journal du coffre s'applique mise à jour par mise à jour : le retrait décidé par un appareil
  // peut arriver après l'entrée du déplacement, dans une mise à jour à lui. Son témoin de retrait
  // l'accompagne, et l'appareil qui avait gardé l'exemplaire dans le doute revoit le doublon.
  it('le retrait reçu après coup, dans une mise à jour à part : le voisin échangé entre-temps est reposé', () => {
    const devs = pair(here, there, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    const sent = updatesOf(devs.a);
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    cursorIn(devs.eb, 'Texte');
    press(devs.eb, 'Tab');
    send(devs.b, devs.a);
    shift(devs.eb, 'Texte', -1);
    // Là-bas, le déplacement d'ici arrive d'abord seul : dans le doute, les deux exemplaires restent.
    for (const update of sent) {
      Y.applyUpdate(devs.b, update);
      expect(texts(devs.eb)).toContain('Encadré');
    }
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      here > there
        ? 'doc(callout(paragraph"Texte" paragraph"Encadré") paragraph"Milieu" paragraph"Fin" paragraph"Texte")'
        : 'doc(callout(paragraph"Texte" paragraph"Encadré") paragraph"Milieu" paragraph"Fin")',
    );
  });

  it('une frappe faite dans l’exemplaire gardé dans le doute, puis son retrait reçu seul : elle n’est pas perdue', () => {
    const devs = pair(here, there, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    const sent = updatesOf(devs.a);
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    cursorIn(devs.eb, 'Texte');
    press(devs.eb, 'Tab');
    send(devs.b, devs.a);
    const settled = sent.splice(0);
    shift(devs.eb, 'Texte', -1);
    // Le déplacement d'ici arrive seul là-bas, puis une frappe dans le voisin que l'exemplaire
    // porte maintenant, puis seulement le retrait décidé ici.
    Y.applyUpdate(devs.b, settled[0]);
    typeIn(devs.eb, 'Encadré', ' gardé');
    settled.slice(1).forEach((update) => Y.applyUpdate(devs.b, update));
    sync(devs.a, devs.b);
    expect(copiesOf(devs.ea, 'Encadré')).toEqual(['Encadré gardé']);
    expect(texts(devs.ea).filter((text) => text === 'Milieu' || text === 'Fin')).toEqual([
      'Milieu',
      'Fin',
    ]);
    expectBoth(devs, outline(devs.ea.state.doc));
  });

  it('un troisième appareil règle le doublon sans connaître l’échange : l’appareil qui doutait repose le voisin', () => {
    const devs = pair(here, there, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    const c = new Y.Doc();
    c.clientID = 1000;
    const ec = editorOn(c);
    Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    cursorIn(devs.eb, 'Texte');
    press(devs.eb, 'Tab');
    // Le troisième reçoit les deux déplacements et règle le doublon.
    send(devs.a, c);
    send(devs.b, c);
    expect(copiesOf(ec, 'Texte')).toHaveLength(1);
    // Là-bas : l'échange sur place, puis le déplacement d'ici, reçu de son auteur. Dans le doute,
    // les deux exemplaires restent.
    shift(devs.eb, 'Texte', -1);
    send(devs.a, devs.b);
    expect(copiesOf(devs.eb, 'Texte')).toHaveLength(2);
    // Le règlement du troisième arrive ensuite, sans aucun déplacement nouveau.
    send(c, devs.b);
    for (let round = 0; round < 3; round++) {
      sync(devs.a, devs.b);
      sync(devs.a, c);
      sync(devs.b, c);
    }
    expect(texts(ec).filter((text) => text !== 'Texte')).toEqual(['Encadré', 'Milieu', 'Fin']);
    expect(outline(ec.state.doc)).toBe(outline(devs.ea.state.doc));
    expectBoth(devs, outline(ec.state.doc));
  });

  it.each([[9], [0.5]])(
    'un troisième appareil (client × %d) tape dans le voisin échangé avant d’apprendre le retrait : sa frappe y est une fois, sur les trois',
    (factor) => {
      const devs = pair(here, there, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
      const c = new Y.Doc();
      c.clientID = Math.round(10 * factor);
      const ec = editorOn(c);
      drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
      cursorIn(devs.eb, 'Texte');
      press(devs.eb, 'Tab');
      send(devs.b, devs.a);
      shift(devs.eb, 'Texte', -1);
      // Le troisième ne connaît que l'encadré de là-bas, et tape dans le voisin échangé.
      Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.b));
      typeIn(ec, 'Encadré', ' du troisième');
      send(devs.a, devs.b);
      for (let round = 0; round < 3; round++) {
        sync(devs.a, devs.b);
        sync(devs.a, c);
        sync(devs.b, c);
      }
      expect(texts(ec).filter((text) => text.startsWith('Encadré'))).toEqual([
        'Encadré du troisième',
      ]);
      expect(texts(ec).filter((text) => text === 'Milieu' || text === 'Fin')).toEqual([
        'Milieu',
        'Fin',
      ]);
      expect(copiesOf(ec, 'Texte').every((text) => text === 'Texte')).toBe(true);
      expect(outline(ec.state.doc)).toBe(outline(devs.ea.state.doc));
      expectBoth(devs, outline(ec.state.doc));
    },
  );
});

describe('ce que laisse le retrait d’un exemplaire', () => {
  it.each([
    [1, 2],
    [2, 1],
  ])(
    'transformé en encadré ici (client %i), déplacé là-bas (client %i) : jamais d’encadré vide',
    (here, there) => {
      const devs = pair(here, there, p('Début'), p('Texte'), p('Milieu'), p('Fin'));
      transform(devs.ea, 'Texte', 'callout');
      drop(devs.eb, 'Texte', devs.eb.state.doc.content.size);
      sync(devs.a, devs.b);
      expect(copiesOf(devs.ea, 'Texte')).toEqual(['Texte']);
      expectBoth(
        devs,
        here > there
          ? 'doc(paragraph"Début" callout(paragraph"Texte") paragraph"Milieu" paragraph"Fin")'
          : 'doc(paragraph"Début" paragraph"Milieu" paragraph"Fin" paragraph"Texte")',
      );
    },
  );

  it('seul dans un encadré qui existait avant : il y laisse un paragraphe vide', () => {
    const devs = pair(1, 2, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    // L'autre paragraphe de l'encadré est supprimé : l'exemplaire y reste seul.
    let at = -1;
    devs.ea.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === 'Encadré') at = pos;
    });
    devs.ea.view.dispatch(devs.ea.state.tr.delete(at, at + devs.ea.state.doc.nodeAt(at)!.nodeSize));
    expect(outline(devs.ea.state.doc)).toBe(
      'doc(callout(paragraph"Texte") paragraph"Milieu" paragraph"Fin")',
    );
    drop(devs.eb, 'Texte', devs.eb.state.doc.content.size);
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph) paragraph"Milieu" paragraph"Fin" paragraph"Texte")');
  });
});

describe('texte resté en place après le départ de son contenu', () => {
  it('une frappe arrivée dans ce texte, recopié ensuite par un autre déplacement, n’est pas doublée', () => {
    const devs = pair(1, 2, bullets(item(p('Un')), item(p('Deux'))), p('Fin'));
    typeIn(devs.ea, 'Un', ' ici');
    // Le paragraphe sort de son élément de liste : l'élément reste, vidé sur place.
    shift(devs.eb, 'Un', 1);
    send(devs.a, devs.b);
    // La liste est recréée, avec la frappe arrivée entre-temps dans l'élément vidé.
    shift(devs.eb, 'Un', -1);
    sync(devs.a, devs.b);
    expect(texts(devs.ea).join('|').split(' ici')).toHaveLength(2);
    expect(copiesOf(devs.ea, 'Un')).toEqual(['Un ici']);
    expectBoth(devs, outline(devs.ea.state.doc));
  });
});

describe('registre abîmé', () => {
  const damaged = (change: (entry: MoveEntry, key: string) => [string, unknown]) => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    const moves = devs.a.getMap<MoveEntry>(MOVES);
    for (const [key, entry] of [...moves.entries()]) {
      const [next, value] = change(entry, key);
      moves.delete(key);
      moves.set(next, value as MoveEntry);
    }
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    return devs;
  };
  // Comme avant le registre : la frappe se perd, la page reste valide et rien d'autre ne bouge.
  const untouched =
    'doc(callout(paragraph"Encadré") paragraph"Milieu" paragraph"Fin" paragraph"Texte")';

  it('une entrée sans `by` est ignorée', () => {
    expectBoth(
      damaged((entry, key) => [key, { to: entry.to, known: entry.known }]),
      untouched,
    );
  });

  it('une entrée dont `by` n’est pas fait de trois entiers est ignorée', () => {
    expectBoth(
      damaged((entry, key) => [key, { ...entry, by: [entry.by[0], 'x', entry.by[2]] }]),
      untouched,
    );
  });

  it('une entrée dont une horloge de `by` n’est pas un entier est ignorée', () => {
    expectBoth(
      damaged((entry, key) => [
        key,
        { ...entry, by: [entry.by[0], entry.by[1], entry.by[2] + 0.5] },
      ]),
      untouched,
    );
  });

  it('une entrée dont `by` contredit sa clé est ignorée', () => {
    expectBoth(
      damaged((entry, key) => [key, { ...entry, by: [entry.by[0], entry.by[1] + 1, entry.by[2]] }]),
      untouched,
    );
  });

  it('une entrée dont la fin précède le début est ignorée', () => {
    expectBoth(
      damaged((entry, key) => [key, { ...entry, by: [entry.by[0], entry.by[1], entry.by[1] - 1] }]),
      untouched,
    );
  });

  it('une clé d’un autre format est ignorée', () => {
    expectBoth(
      damaged((entry, key) => [key.split('/')[0], entry]),
      untouched,
    );
  });

  it('une provenance illisible n’empêche pas le report', () => {
    expectBoth(
      damaged((entry, key) => [key, { ...entry, src: [1, 2, 'x'] }]),
      'doc(callout(paragraph"Encadré") paragraph"Milieu" paragraph"Fin" paragraph"Texte modifié")',
    );
  });
});

describe('limites connues', () => {
  // Quatrième relecture. Le même bloc déposé des deux côtés (A en fin de liste, B avant « Bas ») :
  // l'exemplaire de B gagne, A retire le sien. Puis A supprime l'encadré ; B, sans rien recevoir,
  // y dépose le bloc, puis le supprime (ou supprime l'encadré).
  const settled = (here: number, there: number) => {
    const devs = pair(
      here,
      there,
      p('Début'),
      p('Texte'),
      bullets(item(p('Un'))),
      p('Fin'),
      callout(p('Encadré')),
      p('Bas'),
    );
    endOfList(devs.ea, 'Texte');
    drop(devs.eb, 'Texte', blockPos(devs.eb, 'Bas'));
    sync(devs.a, devs.b);
    return devs;
  };
  const calloutOf = (editor: Editor) => {
    let at = -1;
    editor.state.doc.forEach((child, offset) => {
      if (child.type.name === 'callout') at = offset;
    });
    return at;
  };
  const removeCallout = (editor: Editor) => {
    const at = calloutOf(editor);
    editor.view.dispatch(editor.state.tr.delete(at, at + editor.state.doc.nodeAt(at)!.nodeSize));
  };
  const intoCallout = (editor: Editor, text: string) => {
    const at = calloutOf(editor);
    drop(editor, text, at + editor.state.doc.nodeAt(at)!.nodeSize - 1);
  };

  it.each(['le bloc', 'l’encadré'])(
    'limite : le bloc déposé par le gagnant dans un encadré supprimé ici, puis supprimé par lui (%s), revient',
    (what) => {
      const devs = settled(1, 2);
      removeCallout(devs.ea);
      intoCallout(devs.eb, 'Texte');
      if (what === 'le bloc') {
        const at = blockPos(devs.eb, 'Texte');
        devs.eb.view.dispatch(
          devs.eb.state.tr.delete(at, at + devs.eb.state.doc.nodeAt(at)!.nodeSize),
        );
      } else removeCallout(devs.eb);
      sync(devs.a, devs.b);
      // Yjs ne dit pas qui a supprimé le bloc : A le voit arrivé mort, exemplaire gagnant d'un
      // doublon dont il a retiré le sien, et le repose. La suppression voulue ne tient pas.
      expectBoth(
        devs,
        'doc(paragraph"Début" bulletList(listItem(paragraph"Un")) paragraph"Fin" paragraph"Texte" paragraph"Bas")',
      );
    },
  );

  it('limite : l’exemplaire gagnant, un élément de liste, déposé dans un encadré supprimé par l’autre : le bloc est perdu', () => {
    // Clients inversés : l'exemplaire de la liste gagne, B retire le sien. B supprime l'encadré ;
    // A y dépose le bloc. Sorti de son élément, le paragraphe a été réécrit sur place : la source
    // arrivée morte est un texte resté là, et rien n'en est reposé. Sans l'extension, l'exemplaire
    // de B serait resté.
    const devs = settled(2, 1);
    removeCallout(devs.eb);
    intoCallout(devs.ea, 'Texte');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(paragraph"Début" bulletList(listItem(paragraph"Un") listItem(paragraph)) paragraph"Fin" paragraph"Bas")',
    );
  });

  it('limite : deux voisins échangés sur place puis remis, une frappe entre les deux, l’un déposé ailleurs par chacun : elle est perdue', () => {
    // Trouvée par la recherche aléatoire (graine 215), déjà là avant la troisième relecture. Les
    // deux échanges réécrivent les textes sur place ; A a déposé « Un » dans la liste entre-temps.
    // Sans l'extension, la frappe reste (« Un b0 » en tête).
    const devs = pair(3, 2, p('Un'), p('Deux'), bullets(item(p('Liste'))), p('Trois'));
    shift(devs.eb, 'Deux', -1);
    endOfList(devs.ea, 'Un');
    send(devs.b, devs.a);
    typeIn(devs.eb, 'Un', ' b0');
    shift(devs.eb, 'Deux', 1);
    endOfList(devs.eb, 'Deux');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(bulletList(listItem(paragraph"Liste") listItem(paragraph"Deux") listItem(paragraph"Un")) paragraph"Trois")',
    );
  });

  it.each([
    [1, 2],
    [2, 1],
  ])(
    'limite : une frappe reportée, puis le bloc joint au précédent par l’auteur du déplacement : elle est perdue (clients %i et %i)',
    (here, there) => {
      const devs = pair(here, there, p('Début'), callout(p('Texte')), p('Fin'));
      drop(devs.eb, 'Texte', devs.eb.state.doc.content.size);
      typeIn(devs.ea, 'Texte', ' tapé');
      // A reçoit le déplacement : sa frappe est reportée dans le bloc neuf, et quitte l'encadré.
      send(devs.b, devs.a);
      // B, sans rien recevoir, fait Retour arrière en tête du bloc : il rejoint « Fin ». Yjs
      // réécrit le texte joint ; la frappe arrivée dans l'ancien bloc part avec lui. Sans
      // l'extension, elle serait restée seule dans l'encadré.
      const at = blockPos(devs.eb, 'Texte') + 1;
      devs.eb.view.dispatch(
        devs.eb.state.tr.setSelection(TextSelection.create(devs.eb.state.doc, at)),
      );
      press(devs.eb, 'Backspace');
      sync(devs.a, devs.b);
      expectBoth(devs, 'doc(paragraph"Début" callout(paragraph) paragraph"FinTexte")');
    },
  );

  it('trois appareils, un déplacement reçu avant la mise à jour dont il dépend : la frappe est perdue', () => {
    const devs = devices(p('Un'), p('Deux'), p('Trois'));
    const c = new Y.Doc();
    const ec = editorOn(c);
    Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
    // Le troisième appareil ajoute un bloc, que seul l'appareil qui déplace reçoit.
    const fromC: Uint8Array[] = [];
    c.on('update', (update: Uint8Array) => fromC.push(update));
    ec.commands.insertContentAt(blockPos(ec, 'Deux'), p('Cinq'));
    fromC.forEach((update) => Y.applyUpdate(devs.a, update));
    const fromA: Uint8Array[] = [];
    devs.a.on('update', (update: Uint8Array) => fromA.push(update));
    drop(devs.ea, 'Trois', blockPos(devs.ea, 'Cinq'));
    typeIn(devs.eb, 'Trois', ' modifié');
    // Le déplacement arrive seul : la suppression s'applique, le reste attend dans Yjs. Quand
    // l'entrée du registre arrive enfin, l'ancien bloc n'est plus lisible.
    fromA.forEach((update) => Y.applyUpdate(devs.b, update));
    expect(texts(devs.eb)).toEqual(['Un', 'Deux']);
    fromC.forEach((update) => Y.applyUpdate(devs.b, update));
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Un" paragraph"Trois" paragraph"Cinq" paragraph"Deux")');
  });

  it('trois appareils, doublon réglé par le troisième, puis l’exemplaire gagnant supprimé par son auteur : la suppression l’emporte, le bloc et ce qui se tapait dans l’autre sont perdus', () => {
    const devs = pair(3, 2, callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    const c = new Y.Doc();
    c.clientID = 1;
    const ec = editorOn(c);
    Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
    drop(devs.ea, 'Texte', devs.ea.state.doc.content.size);
    cursorIn(devs.eb, 'Texte');
    press(devs.eb, 'Tab');
    // Le troisième reçoit les deux déplacements et règle le doublon : l'exemplaire du plus grand
    // client reste, celui de l'encadré est retiré.
    send(devs.a, c);
    send(devs.b, c);
    expect(outline(ec.state.doc)).toBe(
      'doc(callout(paragraph"Encadré") paragraph"Milieu" paragraph"Fin" paragraph"Texte")',
    );
    // Sans avoir rien reçu : l'auteur de l'exemplaire gagnant le supprime, l'autre tape dans le sien.
    const at = blockPos(devs.ea, 'Texte');
    devs.ea.view.dispatch(devs.ea.state.tr.delete(at, at + devs.ea.state.doc.nodeAt(at)!.nodeSize));
    typeIn(devs.eb, 'Texte', 'bb');
    for (let round = 0; round < 3; round++) {
      sync(devs.a, devs.b);
      sync(devs.a, c);
      sync(devs.b, c);
    }
    // Une suppression voulue n'est jamais défaite : l'exemplaire retiré par le troisième ne revient
    // pas, et sa frappe n'a plus de bloc où aller. Sans le règlement, il serait resté avec elle.
    const rest = 'doc(callout(paragraph"Encadré") paragraph"Milieu" paragraph"Fin")';
    expect(outline(ec.state.doc)).toBe(rest);
    expectBoth(devs, rest);
  });

  it('trois appareils, l’exemplaire gagnant vidé par son auteur (le bloc mis en citation puis supprimé) : il compte comme gardé, le bloc est perdu', () => {
    const [docs, eds] = [[1, 7, 4], [] as Editor[]] as const;
    const all = docs.map((client) => {
      const doc = new Y.Doc();
      doc.clientID = client;
      eds.push(editorOn(doc));
      return doc;
    });
    eds[0].commands.setContent({
      type: 'doc',
      content: [
        bullets(item(p('W1x'), bullets(item(p('W2x')))), item(p('W3x'))),
        p('W4x'),
        callout(p('W5x')),
      ],
    });
    for (const doc of all.slice(1)) Y.applyUpdate(doc, Y.encodeStateAsUpdate(all[0]));
    const [one, seven, four] = eds;
    // Sans rien se dire : le premier passe W4x dans la liste ; le deuxième le met en citation puis
    // le supprime (la citation garde un paragraphe vide) ; le troisième descend W3x et le supprime.
    cursorIn(one, 'W4x');
    press(one, 'Tab');
    transform(seven, 'W4x', 'quote', NESTED_TRANSFORMS);
    const at = blockPos(seven, 'W4x');
    seven.view.dispatch(seven.state.tr.delete(at, at + seven.state.doc.nodeAt(at)!.nodeSize));
    shift(four, 'W3x', 1);
    const gone = blockPos(four, 'W3x');
    four.view.dispatch(four.state.tr.delete(gone, gone + four.state.doc.nodeAt(gone)!.nodeSize));
    for (let round = 0; round < 3; round++)
      for (const [i, j] of [
        [0, 1],
        [0, 2],
        [1, 2],
      ])
        sync(all[i], all[j]);
    // L'exemplaire gagnant (la citation) est vidé, pas supprimé : il compte comme gardé, et celui
    // du premier appareil est retiré. Sans l'extension, W4x serait resté dans l'élément de liste.
    expect(outline(eds[1].state.doc)).toBe(outline(eds[0].state.doc));
    expect(outline(eds[2].state.doc)).toBe(outline(eds[0].state.doc));
    expect(texts(eds[0])).not.toContain('W4x');
  });

  it('un saut de ligne tapé dans un bloc échangé sur place au même moment : ce qui le suit reste dans l’autre bloc', () => {
    const devs = devices(callout(p('Encadré'), p('Texte')), p('Fin'));
    shift(devs.ea, 'Texte', -1);
    typeIn(devs.eb, 'Texte', ' ici');
    cursorIn(devs.eb, 'Texte ici');
    devs.eb.commands.setHardBreak();
    devs.eb.commands.insertContent('suite');
    sync(devs.a, devs.b);
    // La frappe suit le texte réécrit sur place ; le saut de ligne et ce qui le suit sont d'autres
    // enfants du paragraphe, que l'échange ne déplace pas. Rien n'est perdu.
    expectBoth(devs, 'doc(callout(paragraph"Texte ici" paragraph"Encadrésuite") paragraph"Fin")');
    const kinds: string[] = [];
    devs.ea.state.doc
      .child(0)
      .child(1)
      .forEach((node) => kinds.push(node.type.name));
    expect(kinds).toEqual(['text', 'hardBreak', 'text']);
  });

  it('un déplacement annulé (Ctrl+Z) après le report d’une frappe : elle reste où elle a été reportée', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    yUndoPluginKey.getState(devs.ea.state)!.undoManager.stopCapturing();
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    typeIn(devs.eb, 'Texte', ' modifié');
    sync(devs.a, devs.b);
    devs.ea.commands.undo();
    sync(devs.a, devs.b);
    // Rien n'est perdu, mais la frappe reportée ne suit pas le bloc revenu à sa place.
    expectBoth(
      devs,
      'doc(callout(paragraph"Encadré" paragraph" modifié") paragraph"Texte" paragraph"Fin")',
    );
  });
});

/** Livre à `to` les mises à jour gardées par `updatesOf`, une à la fois, comme le journal du coffre. */
const deliver = (updates: Uint8Array[], to: Y.Doc) =>
  updates.splice(0).forEach((update) => Y.applyUpdate(to, update));

/** Dépose le bloc à la fin de la première liste, dans un élément neuf. */
function endOfList(editor: Editor, text: string) {
  let end = -1;
  editor.state.doc.forEach((child, offset) => {
    if (end < 0 && child.type.name === 'bulletList') end = offset + child.nodeSize - 1;
  });
  drop(editor, text, end, 'listItem');
}

/** Les deux appareils au repos, après une livraison en file dans les deux sens. */
function settleQueued(devs: ReturnType<typeof pair>, fromA: Uint8Array[], fromB: Uint8Array[]) {
  deliver(fromA, devs.b);
  deliver(fromB, devs.a);
  sync(devs.a, devs.b);
  expect(outline(devs.eb.state.doc)).toBe(outline(devs.ea.state.doc));
  devs.ea.state.doc.check();
  return texts(devs.ea);
}

// Trouvés par une livraison en file (une mise à jour à la fois) : ce qu'un appareil écrit dans un
// conteneur que l'autre remplace ou retire au même moment.
describe.each([
  [1, 2],
  [2, 1],
  [2, 3],
  [3, 2],
])('liste recréée ou retirée par l’autre appareil, clients %i et %i', (here, there) => {
  const beside = () => pair(here, there, p('Deux'), p('Un'), bullets(item(p('Liste'))), p('Fin'));
  const listed = () =>
    pair(here, there, bullets(item(p('Un')), item(p('Deux'))), p('Trois'), p('Fin'));

  it('deux blocs déposés au même moment dans la même liste, l’un juste à côté d’elle : les deux y sont', () => {
    const devs = beside();
    // Déposé depuis la place voisine, l'éditeur recrée la liste entière, avec un élément de plus :
    // ce n'est plus la même liste. Là-bas, l'autre bloc entre dans l'ancienne.
    endOfList(devs.ea, 'Un');
    endOfList(devs.eb, 'Deux');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(bulletList(listItem(paragraph"Liste") listItem(paragraph"Un") listItem(paragraph"Deux")) paragraph"Fin")',
    );
  });

  it('la frappe faite ici dans le bloc que l’autre dépose dans l’ancienne liste est reposée avec lui', () => {
    const devs = beside();
    const [fromA, fromB] = [updatesOf(devs.a), updatesOf(devs.b)];
    endOfList(devs.ea, 'Un');
    typeIn(devs.ea, 'Deux', ' ici');
    endOfList(devs.eb, 'Deux');
    typeIn(devs.eb, 'Deux', ' là-bas');
    // Le dépôt de là-bas arrive ici dans une liste déjà remplacée : rien où reporter la frappe.
    // Le bloc revient avec elle ; l'exemplaire de là-bas suit ses voisins dans la liste neuve.
    expect(settleQueued(devs, fromA, fromB)).toEqual([
      'Deux ici',
      'Liste',
      'Un',
      'Deux là-bas',
      'Fin',
    ]);
  });

  it('un élément sorti de sa liste ici, déposé en fin de liste et modifié là-bas : la frappe reste', () => {
    const devs = listed();
    const [fromA, fromB] = [updatesOf(devs.a), updatesOf(devs.b)];
    cursorIn(devs.ea, 'Un');
    press(devs.ea, 'Tab', true);
    endOfList(devs.eb, 'Un');
    typeIn(devs.eb, 'Un', ' là-bas');
    const rest = settleQueued(devs, fromA, fromB);
    expect(rest.join('|').split(' là-bas').length - 1).toBeGreaterThanOrEqual(1);
    expect(rest.filter((text) => text.startsWith('Deux'))).toEqual(['Deux']);
  });

  // L'appareil qui recrée la liste reçoit d'abord la sortie de l'élément : il règle le doublon et
  // retire son exemplaire. Le dépôt arrive ensuite, dans la liste qu'il a déjà remplacée : sans
  // reposer l'exemplaire gagnant, le bloc n'en aurait plus aucun.
  it.each(['ici', 'là-bas'])(
    'un élément sorti de sa liste puis redéposé à sa fin %s, pendant que l’autre recrée la liste : il reste',
    (where) => {
      const devs = pair(here, there, p('Début'), bullets(item(p('Un')), item(p('Deux'))), p('Fin'));
      const [fromA, fromB] = [updatesOf(devs.a), updatesOf(devs.b)];
      const [mover, other] = where === 'ici' ? [devs.ea, devs.eb] : [devs.eb, devs.ea];
      cursorIn(mover, 'Deux');
      press(mover, 'Tab', true);
      endOfList(mover, 'Deux');
      shift(other, 'Un', -1);
      expect(settleQueued(devs, fromA, fromB).filter((text) => text === 'Deux')).toEqual(['Deux']);
    },
  );

  it('une liste retirée là-bas avec l’exemplaire perdant, où un élément était entré ici : elle revient avec lui', () => {
    const devs = listed();
    const [fromA, fromB] = [updatesOf(devs.a), updatesOf(devs.b)];
    cursorIn(devs.ea, 'Un');
    press(devs.ea, 'Tab', true);
    shift(devs.eb, 'Trois', -1);
    endOfList(devs.eb, 'Un');
    typeIn(devs.eb, 'Un', ' là-bas');
    const rest = settleQueued(devs, fromA, fromB);
    expect(copiesOf(devs.ea, 'Un')).toContain('Un là-bas');
    expect(rest.filter((text) => /^(Deux|Trois|Fin)/.test(text))).toHaveLength(3);
  });

  it('un bloc entré dans un encadré dont le seul bloc sort là-bas : il suit l’encadré réécrit à côté', () => {
    const devs = pair(here, there, callout(p('Un')), p('Deux'), p('Fin'));
    cursorIn(devs.ea, 'Deux');
    press(devs.ea, 'Tab');
    typeIn(devs.ea, 'Deux', ' ici');
    // Là-bas, « Un » passe au-dessus de l'encadré : l'éditeur supprime l'encadré et en écrit un
    // autre à côté, autour d'un paragraphe vide.
    shift(devs.eb, 'Un', -1);
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Un" callout(paragraph paragraph"Deux ici") paragraph"Fin")');
  });

  it('trois appareils : l’exemplaire gagnant d’un doublon réglé suit l’encadré qu’un troisième réécrit', () => {
    const devs = pair(here, there, callout(p('Un')), p('Deux'), p('Trois'), p('Fin'));
    const c = new Y.Doc();
    c.clientID = 9;
    const ec = editorOn(c);
    Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
    // Le même bloc déplacé des deux côtés : dans l'encadré ici, sous son voisin là-bas.
    cursorIn(devs.ea, 'Deux');
    press(devs.ea, 'Tab');
    shift(devs.eb, 'Deux', 1);
    sync(devs.a, devs.b);
    // Sans avoir rien reçu, le troisième sort le seul bloc de l'encadré.
    shift(ec, 'Un', -1);
    for (let round = 0; round < 3; round++) {
      sync(devs.a, devs.b);
      sync(devs.a, c);
      sync(devs.b, c);
    }
    expect(outline(devs.eb.state.doc)).toBe(outline(devs.ea.state.doc));
    expect(outline(ec.state.doc)).toBe(outline(devs.ea.state.doc));
    expect(copiesOf(ec, 'Deux').length).toBeGreaterThanOrEqual(1);
    expect(texts(ec).filter((text) => /^(Un|Trois|Fin)/.test(text))).toEqual([
      'Un',
      'Trois',
      'Fin',
    ]);
  });

  it('deux voisins échangés des deux côtés, après une frappe restée dans le bloc vidé là-bas : elle n’est ni perdue ni doublée', () => {
    const devs = pair(here, there, callout(p('Un')), p('Deux'), p('Fin'));
    const fromA = updatesOf(devs.a);
    typeIn(devs.ea, 'Un', ' ici');
    cursorIn(devs.ea, 'Deux');
    press(devs.ea, 'Tab');
    const typed = Y.encodeStateAsUpdate(devs.a);
    shift(devs.ea, 'Un ici', 1);
    const fromB = updatesOf(devs.b);
    const two = blockPos(devs.eb, 'Deux');
    drop(devs.eb, 'Un', two + devs.eb.state.doc.nodeAt(two)!.nodeSize);
    // La frappe arrive là-bas dans le bloc vidé, qui est ensuite échangé avec son voisin : elle
    // part dans la copie de cet échange. Ici, le même échange l'avait déjà emportée.
    Y.applyUpdate(devs.b, typed);
    shift(devs.eb, 'Deux', -1);
    const rest = settleQueued(devs, fromA, fromB);
    expect(rest.join('|').split(' ici').length - 1).toBe(1);
    expect(rest.filter((text) => text.startsWith('Deux'))).toEqual(['Deux']);
  });
});

/** Supprime le bloc de premier niveau qui porte `text`. */
function cutTop(editor: Editor, text: string) {
  const $pos = editor.state.doc.resolve(blockPos(editor, text));
  const top = $pos.depth === 0 ? $pos.pos : $pos.before(1);
  editor.view.dispatch(editor.state.tr.delete(top, top + editor.state.doc.nodeAt(top)!.nodeSize));
}

// Ce que les règles des conteneurs ne doivent pas faire : reposer ce que l'autre a supprimé exprès,
// suivre un conteneur qui est encore là, d'un autre type, ou qui n'est pas de la même écriture.
describe.each([
  [1, 2],
  [2, 1],
])('conteneur supprimé exprès, encore là ou d’un autre type, clients %i et %i', (here, there) => {
  it('un bloc déposé dans une liste que son auteur supprime ensuite : il n’est pas reposé', () => {
    const devs = pair(here, there, p('Deux'), p('Un'), bullets(item(p('Liste'))), p('Fin'));
    typeIn(devs.ea, 'Deux', ' ici');
    endOfList(devs.eb, 'Deux');
    cutTop(devs.eb, 'Liste');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Un" paragraph"Fin")');
  });

  it('un bloc entré dans un encadré que son auteur supprime ensuite : il n’est pas reposé', () => {
    const devs = pair(here, there, callout(p('Un')), p('Deux'), p('Fin'));
    typeIn(devs.ea, 'Deux', ' ici');
    cursorIn(devs.eb, 'Deux');
    press(devs.eb, 'Tab');
    cutTop(devs.eb, 'Un');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(paragraph"Fin")');
  });

  it('un bloc déplacé deux fois là-bas, arrivé dans une liste remplacée ici : la frappe d’ici est reposée', () => {
    const devs = pair(here, there, p('Deux'), p('X'), p('Un'), bullets(item(p('Liste'))), p('Fin'));
    endOfList(devs.ea, 'Un');
    typeIn(devs.ea, 'Deux', ' ici');
    // Le second déplacement seul arrive dans la liste remplacée : il faut suivre le registre.
    shift(devs.eb, 'Deux', 1);
    endOfList(devs.eb, 'Deux');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(paragraph"Deux ici" paragraph"X" bulletList(listItem(paragraph"Liste") listItem(paragraph"Un") listItem(paragraph"Deux")) paragraph"Fin")',
    );
  });

  it('un bloc sorti d’un encadré que son auteur supprime ensuite, arrivé dans une liste remplacée ici : rien n’est écrit dans l’encadré supprimé', () => {
    const devs = pair(
      here,
      there,
      callout(p('Deux'), p('Q')),
      p('X'),
      p('Un'),
      bullets(item(p('Liste'))),
      p('Fin'),
    );
    endOfList(devs.ea, 'Un');
    typeIn(devs.ea, 'Deux', ' ici');
    endOfList(devs.eb, 'Deux');
    cutTop(devs.eb, 'Q');
    const written = Y.getState(devs.a.store, devs.a.clientID);
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(paragraph"X" bulletList(listItem(paragraph"Liste") listItem(paragraph"Un") listItem(paragraph"Deux")) paragraph"Fin")',
    );
    // La place du bloc a été supprimée exprès : la suppression l'emporte, rien n'y est reposé.
    expect(Y.getState(devs.a.store, devs.a.clientID)).toBe(written);
  });

  it('un élément passé sous son voisin là-bas pendant qu’un bloc entre dans la liste ici : la liste est encore là, le bloc n’est pas doublé', () => {
    const devs = pair(
      here,
      there,
      bullets(item(p('Un')), item(p('Deux')), item(p('Trois'))),
      p('X'),
      p('Bloc'),
      p('Fin'),
    );
    endOfList(devs.ea, 'Bloc');
    cursorIn(devs.eb, 'Deux');
    press(devs.eb, 'Tab');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(bulletList(listItem(paragraph"Un" bulletList(listItem(paragraph"Deux"))) listItem(paragraph"Trois") listItem(paragraph"Bloc")) paragraph"X" paragraph"Fin")',
    );
  });

  it('un élément sorti d’une liste imbriquée là-bas pendant qu’un bloc y entre ici : le bloc suit la liste recréée, pas celle du dessus', () => {
    const devs = pair(
      here,
      there,
      bullets(item(p('Un'), bullets(item(p('Deux')), item(p('Trois'))))),
      p('X'),
      p('Bloc'),
      p('Fin'),
    );
    const three = blockPos(devs.ea, 'Trois');
    drop(devs.ea, 'Bloc', three + devs.ea.state.doc.nodeAt(three)!.nodeSize + 1, 'listItem');
    cursorIn(devs.eb, 'Deux');
    press(devs.eb, 'Tab', true);
    sync(devs.a, devs.b);
    // « Deux » rejoint la liste du dessus, qui existait déjà ; « Trois » part dans une liste neuve.
    expectBoth(
      devs,
      'doc(bulletList(listItem(paragraph"Un") listItem(paragraph"Deux" bulletList(listItem(paragraph"Trois") listItem(paragraph"Bloc")))) paragraph"X" paragraph"Fin")',
    );
  });

  it('un bloc sorti d’un encadré vers un encadré neuf posé à côté : l’ancien est encore là, sa frappe y reste', () => {
    const devs = pair(here, there, callout(p('P'), p('Q')), p('Fin'));
    typeIn(devs.ea, 'Q', ' ici');
    drop(devs.eb, 'P', blockPos(devs.eb, 'Fin'), 'callout');
    sync(devs.a, devs.b);
    expectBoth(devs, 'doc(callout(paragraph"Q ici") callout(paragraph"P") paragraph"Fin")');
  });

  it('une liste changée en liste de tâches là-bas pendant qu’un bloc y entre ici : rien n’est reporté dans un conteneur d’un autre type', () => {
    const devs = pair(
      here,
      there,
      bullets(item(p('Un')), item(p('Deux'))),
      p('X'),
      p('Bloc'),
      p('Fin'),
    );
    endOfList(devs.ea, 'Bloc');
    transform(devs.eb, 'Un', 'taskList', NESTED_TRANSFORMS);
    sync(devs.a, devs.b);
    // Le bloc entré ici part avec l'ancienne liste, comme avant #592 : un élément de liste reporté
    // dans une liste de tâches rendrait le document invalide, et la liste entière serait perdue.
    expectBoth(
      devs,
      'doc(taskList(taskItem(paragraph"Un") taskItem(paragraph"Deux")) paragraph"X" paragraph"Fin")',
    );
  });
});

// Deux suites trouvées par la recherche aléatoire, où une garde des conteneurs évite un doublon :
// l'enveloppe n'est relevée qu'après un retrait noté par un autre appareil, et le conteneur réécrit
// à côté est de la même écriture que le déplacement.
describe('suites de gestes trouvées par la recherche aléatoire', () => {
  it('une liste remplacée deux fois là-bas, reçue en une fois : aucun bloc n’est doublé', () => {
    const devs = pair(
      3,
      2,
      bullets(item(p('Un')), item(p('Deux'))),
      p('Trois'),
      p('Quatre'),
      p('Fin'),
    );
    endOfList(devs.eb, 'Trois');
    endOfList(devs.eb, 'Un');
    drop(devs.ea, 'Trois', 0);
    typeIn(devs.eb, 'Un', ' b0');
    shift(devs.eb, 'Un b0', 1);
    endOfList(devs.eb, 'Un b0');
    send(devs.b, devs.a);
    sync(devs.a, devs.b);
    expect(outline(devs.eb.state.doc)).toBe(outline(devs.ea.state.doc));
    expect(texts(devs.ea)).toEqual(['Un', 'Deux', 'Trois', '', 'Un b0', 'Quatre', 'Fin']);
  });

  it('un élément sorti de sa liste ici, la liste réécrite par un autre déplacement : il n’est pas doublé', () => {
    const devs = pair(
      3,
      2,
      bullets(item(p('Un')), item(p('Deux'))),
      p('Trois'),
      p('Quatre'),
      p('Fin'),
    );
    typeIn(devs.eb, 'Deux', ' b0');
    drop(devs.eb, 'Deux b0', 39);
    shift(devs.ea, 'Un', -1);
    shift(devs.ea, 'Trois', -1);
    typeIn(devs.eb, 'Deux b0', ' b1');
    endOfList(devs.eb, 'Un');
    drop(devs.ea, 'Un', 11);
    sync(devs.a, devs.b);
    expect(outline(devs.eb.state.doc)).toBe(outline(devs.ea.state.doc));
    expect(texts(devs.ea)).toEqual(['Trois', 'Un', '', 'Deux', 'Quatre', 'Fin', 'Deux b0 b1']);
  });
});

describe('conteneur déplacé', () => {
  it('une frappe dans un de ses blocs et un bloc ajouté dedans suivent l’encadré', () => {
    const devs = devices(p('Début'), callout(p('Un'), p('Deux')), p('Fin'));
    const { tr } = devs.ea.state;
    const box = devs.ea.state.doc.child(0).nodeSize;
    expect(shiftBlock(tr, box, -1)).toBe(0);
    devs.ea.view.dispatch(tr);
    expect(outline(devs.ea.state.doc.child(0))).toBe('callout(paragraph"Un" paragraph"Deux")');
    typeIn(devs.eb, 'Un', ' modifié');
    cursorIn(devs.eb, 'Un modifié');
    devs.eb.commands.splitBlock();
    devs.eb.commands.insertContent('Ajouté');
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(callout(paragraph"Un modifié" paragraph"Ajouté" paragraph"Deux") paragraph"Début" paragraph"Fin")',
    );
  });
});

describe('bloc déplacé dans un conteneur déplacé ailleurs au même moment', () => {
  it('il suit le conteneur, avec ce qui s’y tape', () => {
    const devs = devices(p('Début'), callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    typeIn(devs.ea, 'Texte', ' ici');
    // L'encadré part en bas de page : un autre élément, où le bloc entré là-bas n'est pas.
    const at = blockPos(devs.eb, 'Début');
    const from = at + devs.eb.state.doc.nodeAt(at)!.nodeSize;
    const node = devs.eb.state.doc.nodeAt(from)!;
    const line = { top: 0, left: 0, width: 0 };
    const pos = devs.eb.state.doc.content.size;
    expect(moveBlock(devs.eb.view, { pos: from, node }, { pos, node, line }, false)).toBe(true);
    // L'éditeur garde un paragraphe vide après un encadré en fin de page.
    expect(outline(devs.eb.state.doc)).toBe(
      'doc(paragraph"Début" paragraph"Texte" paragraph"Milieu" paragraph"Fin" callout(paragraph"Encadré") paragraph)',
    );
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(paragraph"Début" paragraph"Milieu" paragraph"Fin" callout(paragraph"Encadré" paragraph"Texte ici") paragraph)',
    );
  });
});

describe('appareil d’une version d’avant (sans registre des déplacements)', () => {
  const olds: Editor[] = [];
  afterEach(() => olds.splice(0).forEach((editor) => editor.destroy()));
  /** L'éditeur tel qu'il était branché avant #592 : ni registre, ni report. */
  function oldEditorOn(doc: Y.Doc) {
    const editor = new Editor({
      extensions: [
        ...documentExtensions('page', true),
        Collaboration.configure({ document: doc, field: FRAGMENT }),
        DocAttrsSync.configure({ document: doc }),
      ],
    });
    olds.push(editor);
    return editor;
  }

  it('lit et réécrit un document qui porte le registre sans rien perdre, registre compris', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'), p('Bas'));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    sync(devs.a, devs.b);
    const old = new Y.Doc();
    const eo = oldEditorOn(old);
    Y.applyUpdate(old, Y.encodeStateAsUpdate(devs.a));
    expect(outline(eo.state.doc)).toBe(outline(devs.ea.state.doc));
    // L'ancienne version modifie le bloc déplacé et un autre, puis déplace un bloc à son tour.
    typeIn(eo, 'Texte', ' relu');
    typeIn(eo, 'Fin', ' de page');
    cursorIn(eo, 'Fin de page');
    press(eo, 'Tab');
    expect(old.getMap(MOVES).toJSON()).toEqual(devs.a.getMap(MOVES).toJSON());
    exchange(devs.a, old);
    exchange(devs.b, old);
    sync(devs.a, devs.b);
    expectBoth(
      devs,
      'doc(callout(paragraph"Encadré" paragraph"Texte relu" paragraph"Fin de page") paragraph"Bas")',
    );
    expect(outline(eo.state.doc)).toBe(outline(devs.ea.state.doc));
    expect(normalizePm(yDocToJson(old))).toEqual(normalizePm(eo.getJSON()));
    expect(old.getMap(MOVES).toJSON()).toEqual(devs.a.getMap(MOVES).toJSON());
  });

  it('un document écrit par l’ancien code se lit et se modifie comme avant, et ses blocs déplacés ensuite sont suivis', () => {
    const old = new Y.Doc();
    const eo = oldEditorOn(old);
    eo.commands.setContent({
      type: 'doc',
      content: [callout(p('Encadré')), p('Texte'), p('Fin'), p('Bas')],
    });
    cursorIn(eo, 'Texte');
    press(eo, 'Tab');
    expect(outline(eo.state.doc.child(0))).toBe('callout(paragraph"Encadré" paragraph"Texte")');
    expect(old.getMap(MOVES).size).toBe(0);
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const [ea, eb] = [editorOn(a), editorOn(b)];
    Y.applyUpdate(a, Y.encodeStateAsUpdate(old));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(old));
    expect(outline(ea.state.doc)).toBe(outline(eo.state.doc));
    cursorIn(ea, 'Fin');
    press(ea, 'Tab');
    typeIn(eb, 'Fin', ' modifié');
    sync(a, b);
    exchange(a, old);
    const merged =
      'doc(callout(paragraph"Encadré" paragraph"Texte" paragraph"Fin modifié") paragraph"Bas")';
    expectBoth({ a, b, ea, eb }, merged);
    expect(outline(eo.state.doc)).toBe(merged);
  });

  // Limites, fixées ici pour qu'elles ne changent pas sans qu'on le voie : le report demande que
  // l'appareil qui déplace note le déplacement et que celui qui tape le reporte.
  it('un déplacement fait par l’ancienne version n’est pas suivi : la frappe faite ailleurs est perdue, la page reste valide', () => {
    const [a, old] = [new Y.Doc(), new Y.Doc()];
    const [ea, eo] = [editorOn(a), oldEditorOn(old)];
    ea.commands.setContent({ type: 'doc', content: [callout(p('Encadré')), p('Texte'), p('Fin')] });
    Y.applyUpdate(old, Y.encodeStateAsUpdate(a));
    cursorIn(eo, 'Texte');
    press(eo, 'Tab');
    typeIn(ea, 'Texte', ' modifié');
    sync(a, old);
    const merged = 'doc(callout(paragraph"Encadré" paragraph"Texte") paragraph"Fin")';
    expect(outline(ea.state.doc)).toBe(merged);
    expect(outline(eo.state.doc)).toBe(merged);
    expect(() => ea.state.doc.check()).not.toThrow();
  });

  it('une frappe faite sur l’ancienne version dans un bloc déplacé ailleurs est perdue comme avant, sans autre dégât', () => {
    const [a, old] = [new Y.Doc(), new Y.Doc()];
    const [ea, eo] = [editorOn(a), oldEditorOn(old)];
    ea.commands.setContent({ type: 'doc', content: [callout(p('Encadré')), p('Texte'), p('Fin')] });
    Y.applyUpdate(old, Y.encodeStateAsUpdate(a));
    cursorIn(ea, 'Texte');
    press(ea, 'Tab');
    typeIn(eo, 'Texte', ' modifié');
    sync(a, old);
    const merged = 'doc(callout(paragraph"Encadré" paragraph"Texte") paragraph"Fin")';
    expect(outline(ea.state.doc)).toBe(merged);
    expect(outline(eo.state.doc)).toBe(merged);
  });
});

describe('trois appareils', () => {
  it('seul l’appareil qui a tapé reporte sa frappe : elle n’est pas doublée par celui qui la relaie', () => {
    const devs = devices(callout(p('Encadré')), p('Texte'), p('Fin'));
    const c = new Y.Doc();
    const ec = editorOn(c);
    Y.applyUpdate(c, Y.encodeStateAsUpdate(devs.a));
    cursorIn(devs.ea, 'Texte');
    press(devs.ea, 'Tab');
    typeIn(devs.eb, 'Texte', ' modifié');
    // Le troisième appareil reçoit la frappe, puis le déplacement, avant que l'auteur de la
    // frappe ne reçoive le déplacement.
    exchange(devs.b, c);
    exchange(devs.a, c);
    expect(outline(ec.state.doc)).toBe(
      'doc(callout(paragraph"Encadré" paragraph"Texte") paragraph"Fin")',
    );
    sync(devs.a, devs.b);
    sync(devs.b, c);
    sync(devs.a, c);
    const merged = 'doc(callout(paragraph"Encadré" paragraph"Texte modifié") paragraph"Fin")';
    expectBoth(devs, merged);
    expect(outline(ec.state.doc)).toBe(merged);
  });
});

// Troisième relecture : un appareil reporte sa frappe dans l'élément qu'un autre a écrit, puis un
// troisième recrée le conteneur de cet élément sans le connaître. Les six ordres d'identifiants.
describe.each([
  [2, 3, 1],
  [1, 2, 3],
  [1, 3, 2],
  [2, 1, 3],
  [3, 1, 2],
  [3, 2, 1],
])('trois appareils, clients %i, %i et %i', (ia, ib, ic) => {
  it('une frappe déjà reportée dans l’élément d’un autre, dont un troisième recrée la liste : elle n’est pas perdue', () => {
    // Le contenu vient d'un quatrième client, comme une page ouverte avant ailleurs.
    const seed = new Y.Doc();
    seed.clientID = 77;
    editorOn(seed).commands.setContent({
      type: 'doc',
      content: [
        p('Début'),
        callout(p('Encadré')),
        p('Alpha'),
        p('Bravo'),
        bullets(item(p('Un')), item(p('Deux'))),
        p('Charlie'),
        p('Fin'),
      ],
    });
    const docs = [ia, ib, ic].map((client) => {
      const doc = new Y.Doc();
      doc.clientID = client;
      return doc;
    });
    const [ea, eb, ec] = docs.map(editorOn);
    docs.forEach((doc) => Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed)));
    // Sans rien se dire : A tape dans l'encadré, B dépose l'encadré en fin de liste, C sort
    // « Deux » de la liste (l'éditeur réécrit la liste entière).
    typeIn(ea, 'Encadré', ' tapé');
    endOfList(eb, 'Encadré');
    let list = -1;
    ec.state.doc.forEach((child, offset) => {
      if (list < 0 && child.type.name === 'bulletList') list = offset;
    });
    drop(ec, 'Deux', list);
    const [a, b, c] = docs;
    for (let round = 0; round < 4; round++)
      for (const [from, to] of [
        [a, b],
        [a, c],
        [b, a],
        [b, c],
        [c, a],
        [c, b],
      ])
        send(from, to);
    // A reporte sa frappe dans l'élément de B, puis la retire de l'encadré ; la liste recréée par
    // C emporte cet élément, que B reporte sans la frappe (il ne l'a pas encore reçue). A le
    // reporte donc aussi, en entier : le bloc est en double, la frappe n'est pas perdue.
    const out = outline(ea.state.doc);
    expect(outline(eb.state.doc)).toBe(out);
    expect(outline(ec.state.doc)).toBe(out);
    expect(() => ea.state.doc.check()).not.toThrow();
    expect(copiesOf(ea, 'Encadré').sort()).toEqual(['Encadré', 'Encadré tapé']);
    expect(texts(ea).filter((text) => text === 'Deux')).toEqual(['Deux']);
  });
});

// Une source peut porter des milliers d'entrées : les entrées qu'aucune autre ne suit et la
// première se trouvent sans les comparer deux à deux. Même réponse que la définition, comme le cœur
// (`heads_and_earliest_match_their_pairwise_definition`).
describe('entrées d’une même source', () => {
  it('celles qu’aucune autre ne suit, et la première, sont celles de la définition', () => {
    let x = 0x2545f491;
    // Bits hauts du générateur : ses bits bas sont périodiques (une entrée ne citerait jamais son
    // propre client).
    const rnd = (n: number) => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return Math.floor((x / 2 ** 32) * n);
    };
    const later = (entry: MoveEntry, by: MoveEntry['by']) => (entry.known[by[0]] ?? 0) >= by[2];
    const winner = (list: MoveEntry[]) =>
      list.reduce<MoveEntry | null>(
        (best, entry) =>
          !best ||
          entry.by[0] > best.by[0] ||
          (entry.by[0] === best.by[0] && entry.by[1] > best.by[1])
            ? entry
            : best,
        null,
      );
    for (let round = 0; round < 3000; round++) {
      const entries: MoveEntry[] = Array.from({ length: 1 + rnd(7) }, () => {
        const client = 1 + rnd(4);
        const start = rnd(6);
        const known: Record<string, number> = {};
        for (let k = rnd(4); k > 0; k--) known[1 + rnd(4)] = rnd(9);
        return { to: `${client}:${start}`, by: [client, start, start + rnd(3)], known };
      });
      expect(headsOf(entries)).toEqual(
        entries.filter((e) => !entries.some((o) => o !== e && later(o, e.by))),
      );
      expect(earliestOf(entries)).toBe(
        winner(entries.filter((e) => !entries.some((o) => o !== e && later(e, o.by)))),
      );
    }
  });
});
