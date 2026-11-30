import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { prosemirrorJSONToYDoc, ySyncPluginKey } from '@tiptap/y-tiptap';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { docToDocx, docxBlob } from '@/features/export/docx';
import { docToHtml } from '@/features/export/html';
import { docToMarkdown } from '@/features/export/markdown';
import { docToPdfDefinition } from '@/features/export/pdf';
import { DOC_ATTRS, FRAGMENT, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { CODE_COMPATIBLE, CODE_EXCLUDES } from './markRules';
import { collaborationExtensions, fitContent, type ContentProblem } from './sharedContent';

/**
 * Contenu fusionné de deux appareils (`sharedContent.ts`) : deux gestes valides, faits chacun de
 * son côté hors ligne, puis la fusion des `Y.Doc` et la réouverture de la page.
 */

const schema = getSchema(documentExtensions('page', true));
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const text = (value: string, marks: string[] = []): JSONContent => ({
  type: 'text',
  text: value,
  ...(marks.length && { marks: marks.map((type) => ({ type })) }),
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

interface Opened {
  editor: Editor;
  /** Problèmes signalés : `sharedContent.ts`, `y-tiptap` (`onInvalidContent`), `check()` de TipTap. */
  problems: ContentProblem[];
  /** Mises à jour écrites par l'éditeur dans le `Y.Doc` (pas celles reçues). */
  written: Uint8Array[];
  /** Insertions faites ici que le schéma a refusées. */
  refused: string[];
}

const REMOTE = 'autre appareil';

/** Ouvre un éditeur sur le `Y.Doc`, comme `DocumentEditor`. */
function open(ydoc: Y.Doc): Opened {
  const problems: ContentProblem[] = [];
  const refused: string[] = [];
  const written: Uint8Array[] = [];
  ydoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== REMOTE) written.push(update);
  });
  const editor = new Editor({
    extensions: [
      ...documentExtensions('page', true),
      ...collaborationExtensions(ydoc, {
        onProblem: (problem) => problems.push(problem),
        onRefused: (error) => refused.push(error.message),
      }),
    ],
    enableContentCheck: true,
    // Comme `DocumentEditor` : signalée par la garde (sans ceci, TipTap lève l'erreur).
    onContentError: () => {},
  });
  editors.push(editor);
  return { editor, problems, written, refused };
}

type Device = Opened & { ydoc: Y.Doc };

/** Appareil qui ouvre un état reçu. */
function device(state: Uint8Array): Device {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, state, REMOTE);
  return { ydoc, ...open(ydoc) };
}

/** Deux appareils partis du même document, chacun avec son éditeur. */
function twoDevices(base: JSONContent): [Device, Device] {
  const start = Y.encodeStateAsUpdate(prosemirrorJSONToYDoc(schema, base, FRAGMENT));
  return [device(start), device(start)];
}

/** État fusionné des appareils, sans éditeur ouvert dessus. */
function merged(...docs: Y.Doc[]): Y.Doc {
  const out = new Y.Doc();
  for (const d of docs) Y.applyUpdate(out, Y.encodeStateAsUpdate(d), REMOTE);
  return out;
}

const json = (ydoc: Y.Doc) => JSON.stringify(yDocToJson(ydoc));

/** Réouverture à froid : le document s'ouvre modifiable et rien n'est écrit. */
function reopen(ydoc: Y.Doc): Opened {
  const before = json(ydoc);
  const opened = open(ydoc);
  expect(opened.problems).toEqual([]);
  expect(opened.editor.isEditable).toBe(true);
  expect(() => opened.editor.state.doc.check()).not.toThrow();
  expect(opened.written).toEqual([]);
  expect(json(ydoc)).toBe(before);
  return opened;
}

/**
 * Deux appareils rouvrent l'état fusionné, écrivent chacun (la réparation part avec leur saisie),
 * puis reçoivent chacun l'écriture de l'autre, éditeur ouvert : aucun n'écrit en réponse, les deux
 * convergent, et l'état final se rouvre sans rien écrire.
 */
function bothWrite(state: Y.Doc, onC: (e: Editor) => void, onD: (e: Editor) => void): Opened {
  const start = Y.encodeStateAsUpdate(state);
  const [c, d] = [device(start), device(start)];
  for (const one of [c, d]) {
    expect(one.problems).toEqual([]);
    expect(one.written).toEqual([]);
  }
  onC(c.editor);
  onD(d.editor);
  const fromC = Y.encodeStateAsUpdate(c.ydoc);
  const fromD = Y.encodeStateAsUpdate(d.ydoc);
  const before = [c.written.length, d.written.length];
  Y.applyUpdate(c.ydoc, fromD, REMOTE);
  Y.applyUpdate(d.ydoc, fromC, REMOTE);
  expect([c.written.length, d.written.length]).toEqual(before);
  expect(json(c.ydoc)).toBe(json(d.ydoc));
  expect(c.editor.getJSON()).toEqual(d.editor.getJSON());
  const final = reopen(merged(c.ydoc, d.ydoc));
  expect(final.editor.getJSON()).toEqual(c.editor.getJSON());
  return final;
}

/** Textes du document, dans l'ordre (aucun ne doit se perdre). */
const texts = (node: PMNode | JSONContent): string[] => {
  const out: string[] = [];
  const walk = (n: JSONContent) => {
    if (n.type === 'text') out.push(n.text ?? '');
    n.content?.forEach(walk);
  };
  walk('toJSON' in node ? (node.toJSON() as JSONContent) : node);
  return out;
};
const allText = (node: PMNode | JSONContent) => texts(node).join('');

const marksOf = (editor: Editor, value: string): string[] => {
  let found: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isText && node.text === value) found = node.marks.map((m) => m.type.name);
  });
  return found;
};

/** Position juste après le texte `value` (premier trouvé). */
const after = (editor: Editor, value: string): number => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value))
      at = pos + node.text.indexOf(value) + value.length;
  });
  expect(at, value).toBeGreaterThan(0);
  return at;
};
const typeAt = (value: string, typed: string) => (e: Editor) =>
  e.chain().setTextSelection(after(e, value)).insertContent(typed).run();

/** Gestes de la barre de mise en forme, une marque chacun. */
const GESTURES: Record<string, (editor: Editor) => boolean> = {
  bold: (e) => e.commands.toggleBold(),
  italic: (e) => e.commands.toggleItalic(),
  underline: (e) => e.commands.toggleUnderline(),
  strike: (e) => e.commands.toggleStrike(),
  highlight: (e) => e.commands.toggleHighlight({ color: '#fff59d' }),
  textStyle: (e) => e.commands.setColor('#c62828'),
  link: (e) => e.commands.setLink({ href: 'https://inkoi.app' }),
  indexTerm: (e) => e.commands.setMark('indexTerm', { entry: 'phare', sub: 'feux' }),
  // Exposant et indice (PR 529) : le code l'emporte sur eux comme sur le gras.
  superscript: (e) => e.commands.toggleSuperscript(),
  subscript: (e) => e.commands.toggleSubscript(),
};
const APPEARANCE = CODE_EXCLUDES.filter((name) => name !== 'code');

/** Gras (ou autre) sur un appareil, code sur l'autre, sur « phare ». */
function markAndCode(name: string, base = doc(p(text('le phare')), p(text('suite')))): Y.Doc {
  const [a, b] = twoDevices(base);
  a.editor.commands.setTextSelection({ from: 4, to: 9 });
  expect(GESTURES[name](a.editor)).toBe(true);
  b.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
  return merged(a.ydoc, b.ydoc);
}

describe('marques : code ici, une autre marque là', () => {
  it('chaque marque du schéma est rangée : exclue par le code, ou posée sur lui', () => {
    const names = Object.keys(schema.marks).sort();
    expect([...CODE_EXCLUDES, ...CODE_COMPATIBLE].sort()).toEqual(names);
    const code = schema.marks.code;
    expect(names.filter((name) => code.excludes(schema.marks[name])).sort()).toEqual(
      [...CODE_EXCLUDES].sort(),
    );
    expect(Object.keys(GESTURES).sort()).toEqual(names.filter((n) => n !== 'code'));
  });

  it.each(APPEARANCE)('%s + code : la page reste modifiable, le code l’emporte', (name) => {
    const both = markAndCode(name);
    // Le `Y.Doc` garde les deux marques : rien n'est réécrit à la fusion ni à l'ouverture.
    expect(json(both)).toContain(`"type":"${name}"`);
    const { editor } = reopen(both);
    expect(texts(editor.state.doc)).toEqual(['le ', 'phare', 'suite']);
    expect(marksOf(editor, 'phare')).toEqual(['code']);
  });

  it.each(CODE_COMPATIBLE)('%s + code : les deux restent, rien à réparer ni à perdre', (name) => {
    const both = markAndCode(name);
    const { editor } = reopen(both);
    expect(marksOf(editor, 'phare').sort()).toEqual([name, 'code'].sort());
    // Une saisie dans le paragraphe n'efface ni l'adresse ni l'entrée de l'autre appareil.
    editor.chain().setTextSelection(2).insertContent('-').run();
    const marks = yDocToJson(both).content?.[0].content?.at(-1)?.marks ?? [];
    expect(marks.map((m) => m.type).sort()).toEqual([name, 'code'].sort());
    const attrs = marks.find((m) => m.type === name)?.attrs;
    expect(attrs).toMatchObject(
      name === 'link' ? { href: 'https://inkoi.app' } : { entry: 'phare', sub: 'feux' },
    );
  });

  it('sur un seul appareil, un lien se pose sur du code et le code garde le lien', () => {
    const [a] = twoDevices(doc(p(text('le phare'))));
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).setLink({ href: 'https://a.fr' }).run();
    expect(marksOf(a.editor, 'phare').sort()).toEqual(['code', 'link']);
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleBold().run();
    expect(marksOf(a.editor, 'phare').sort()).toEqual(['code', 'link']);
  });

  it('même résultat quel que soit l’appareil et l’ordre des gestes', () => {
    const base = doc(p(text('le phare')));
    const [a, b] = twoDevices(base);
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleBold().run();
    b.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
    const [c, d] = twoDevices(base);
    c.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
    d.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleBold().run();
    const shown = [merged(a.ydoc, b.ydoc), merged(b.ydoc, a.ydoc), merged(c.ydoc, d.ydoc)].map(
      (ydoc) => reopen(ydoc).editor.getJSON(),
    );
    expect(shown[1]).toEqual(shown[0]);
    expect(shown[2]).toEqual(shown[0]);
  });

  it('la réparation n’est écrite que dans le bloc que l’utilisateur modifie', () => {
    const both = markAndCode('bold');
    const { editor, written } = reopen(both);
    // Saisie dans l'autre paragraphe : le premier garde ses deux marques dans le `Y.Doc`.
    editor.chain().setTextSelection(16).insertContent('!').run();
    expect(written.length).toBeGreaterThan(0);
    const [first, second] = yDocToJson(both).content ?? [];
    expect(first.content?.[1].marks?.map((m) => m.type).sort()).toEqual(['bold', 'code']);
    expect(texts(second)).toEqual(['suite!']);
    // Saisie dans le paragraphe réparé : la réparation rejoint le `Y.Doc`, le texte reste.
    editor.chain().setTextSelection(2).insertContent('-').run();
    const repaired = yDocToJson(both).content?.[0];
    expect(allText(repaired!)).toBe('l-e phare');
    expect(repaired?.content?.at(-1)?.marks?.map((m) => m.type)).toEqual(['code']);
  });

  it('deux appareils écrivent la réparation : ils convergent, sans va-et-vient ni perte', () => {
    const final = bothWrite(markAndCode('bold'), typeAt('l', 'A'), typeAt('phare', 'D'));
    expect(allText(final.editor.state.doc)).toBe('lAe phareDsuite');
    expect(marksOf(final.editor, 'phareD')).toEqual(['code']);
  });

  it('une version d’avant la correction (gras et code enregistrés ensemble) se rouvre', () => {
    // Contenu tel qu'une fusion l'a laissé, puis remis en place depuis l'historique : le cœur
    // l'écrit dans le `Y.Doc` sans le changer.
    const version = doc(
      p({ type: 'text', text: 'commande', marks: [{ type: 'bold' }, { type: 'code' }] }),
    );
    const { editor } = reopen(prosemirrorJSONToYDoc(schema, version, FRAGMENT));
    expect(marksOf(editor, 'commande')).toEqual(['code']);
  });
});

/** Supprime le nœud qui commence à `pos`. */
const remove = (pos: number) => (editor: Editor) => {
  const node = editor.state.doc.nodeAt(pos)!;
  editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
};
const item = (value: string): JSONContent => ({ type: 'listItem', content: [p(text(value))] });
const row = (value: string): JSONContent => ({
  type: 'tableRow',
  content: [{ type: 'tableCell', content: [p(text(value))] }],
});
const column = (value: string): JSONContent => ({ type: 'column', content: [p(text(value))] });

/** Deux gestes, fusion : l'état fusionné, et sa réouverture (modifiable, rien d'écrit). */
function concurrent(
  base: JSONContent,
  onA: (e: Editor) => void,
  onB: (e: Editor) => void,
): { state: Y.Doc; content: JSONContent[] } {
  const [a, b] = twoDevices(base);
  onA(a.editor);
  onB(b.editor);
  const state = merged(a.ydoc, b.ydoc);
  const kept = texts(yDocToJson(state));
  const { editor } = reopen(state);
  expect(texts(editor.state.doc)).toEqual(kept);
  return { state, content: (editor.getJSON() as JSONContent).content ?? [] };
}

/** Un tableau d'une cellule vide, sans rien d'autre. */
const emptyTextIn = (editor: Editor, type: string): number => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === type) {
      node.descendants((inner, offset) => {
        if (at < 0 && inner.isTextblock) at = pos + 1 + offset + 1;
      });
    }
  });
  expect(at, type).toBeGreaterThan(0);
  return at;
};

describe('conteneurs : deux suppressions ou changements faits chacun de son côté', () => {
  it.each<[string, JSONContent, number]>([
    ['bulletList', { type: 'bulletList', content: [item('a'), item('b')] }, 6],
    [
      'taskList',
      {
        type: 'taskList',
        content: ['a', 'b'].map((v) => ({ type: 'taskItem', content: [p(text(v))] })),
      },
      6,
    ],
    ['blockquote', { type: 'blockquote', content: [p(text('a')), p(text('b'))] }, 4],
    ['callout', { type: 'callout', content: [p(text('a')), p(text('b'))] }, 4],
    ['table', { type: 'table', content: [row('a'), row('b')] }, 8],
  ])(
    '%s vidé : un bloc vide où écrire ; écrit des deux côtés, rien ne se perd',
    (type, block, second) => {
      const { state, content } = concurrent(doc(block, p(text('fin'))), remove(1), remove(second));
      expect(content[0].type).toBe(type);
      expect(texts(content[0])).toEqual([]);
      expect(content[0].content).toHaveLength(1);
      // Chacun écrit dans le bloc ajouté : les deux saisies restent (deux blocs, un par appareil).
      const write = (typed: string) => (e: Editor) =>
        e.chain().setTextSelection(emptyTextIn(e, type)).insertContent(typed).run();
      const final = bothWrite(state, write('C'), write('D'));
      const [container] = (final.editor.getJSON() as JSONContent).content ?? [];
      expect(texts(container).sort()).toEqual(['C', 'D']);
      expect(allText(final.editor.state.doc)).toContain('fin');
    },
  );

  it('tableau vidé : une ligne avec une cellule où écrire', () => {
    const { content } = concurrent(
      doc({ type: 'table', content: [row('a'), row('b')] }, p()),
      remove(1),
      remove(8),
    );
    expect(content[0].content?.[0]).toMatchObject({
      type: 'tableRow',
      content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }],
    });
  });

  it('élément de liste sans paragraphe en tête : un paragraphe vide s’ajoute avant', () => {
    const base = doc(
      {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [p(text('a')), p(text('b'))] }],
      },
      p(),
    );
    const { state, content } = concurrent(base, remove(2), (e) =>
      e.chain().setTextSelection(7).setNode('heading', { level: 2 }).run(),
    );
    expect(content[0].content?.[0].content?.map((n) => n.type)).toEqual(['paragraph', 'heading']);
    expect(texts(content[0])).toEqual(['b']);
    // Les deux appareils modifient le titre : chacun écrit son paragraphe ajouté (deux
    // paragraphes vides au plus), les deux saisies restent.
    const final = bothWrite(state, typeAt('b', 'C'), typeAt('b', 'D'));
    const [listItem] = (final.editor.getJSON() as JSONContent).content?.[0].content ?? [];
    expect(listItem.content?.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'heading']);
    expect(allText(listItem)).toMatch(/^b(CD|DC)$/);
  });

  describe('colonnes : acceptées telles quelles, rien ne se déplace', () => {
    function sevenColumns(): Y.Doc {
      const five = ['1', '2', '3', '4', '5'].map(column);
      const add = (at: 'start' | 'end', value: string) => (editor: Editor) => {
        const node = editor.state.schema.nodeFromJSON(column(value));
        const pos = at === 'start' ? 1 : editor.state.doc.child(0).nodeSize - 1;
        editor.view.dispatch(editor.state.tr.insert(pos, node));
      };
      const { state, content } = concurrent(
        doc({ type: 'columns', content: five }, p()),
        add('end', 'A'),
        add('start', 'B'),
      );
      expect(content[0].content?.map((c) => allText(c))).toEqual([
        'B',
        '1',
        '2',
        '3',
        '4',
        '5',
        'A',
      ]);
      return state;
    }

    it('sept colonnes : affichées toutes les sept', () => {
      sevenColumns();
    });

    it('sept colonnes, deux appareils écrivent ailleurs : aucun texte perdu', () => {
      // Sonde P1b de la relecture : l'un tape dans la première colonne, l'autre dans la septième.
      const final = bothWrite(sevenColumns(), typeAt('B', 'c'), typeAt('A', '!'));
      const [columns] = (final.editor.getJSON() as JSONContent).content ?? [];
      expect(columns.content?.map((c) => allText(c))).toEqual([
        'Bc',
        '1',
        '2',
        '3',
        '4',
        '5',
        'A!',
      ]);
    });

    it('sept colonnes, les deux tapent dans la même : rien en double', () => {
      const final = bothWrite(sevenColumns(), typeAt('B', 'c'), typeAt('5', 'd'));
      const [columns] = (final.editor.getJSON() as JSONContent).content ?? [];
      expect(columns.content?.map((c) => allText(c))).toEqual([
        'Bc',
        '1',
        '2',
        '3',
        '4',
        '5d',
        'A',
      ]);
    });

    it('sur cet appareil, une suppression à cheval garde deux colonnes (sonde B4)', () => {
      const [a] = twoDevices(
        doc({ type: 'columns', content: [column('aaa'), column('bbb')] }, p()),
      );
      // Du milieu de « aaa » au milieu de « bbb », puis Suppr.
      a.editor.chain().setTextSelection({ from: 4, to: 11 }).deleteSelection().run();
      const [columns] = (a.editor.getJSON() as JSONContent).content ?? [];
      expect(columns.content?.map((c) => allText(c))).toEqual(['abb', '']);
      expect(yDocToJson(a.ydoc).content?.[0].content).toHaveLength(2);
    });

    it('sur cet appareil, une septième colonne ne s’ajoute pas', () => {
      const six = ['1', '2', '3', '4', '5', '6'].map(column);
      const [a] = twoDevices(doc({ type: 'columns', content: six }, p()));
      const before = json(a.ydoc);
      const node = a.editor.state.schema.nodeFromJSON(column('7'));
      a.editor.view.dispatch(
        a.editor.state.tr.insert(a.editor.state.doc.child(0).nodeSize - 1, node),
      );
      expect(a.editor.state.doc.child(0).childCount).toBe(6);
      expect(json(a.ydoc)).toBe(before);
      // Une colonne de moins reste possible.
      remove(1)(a.editor);
      expect(a.editor.state.doc.child(0).childCount).toBe(5);
    });

    it('reçue à huit colonnes : on peut en retirer une, pas en ajouter', () => {
      const eight = ['1', '2', '3', '4', '5', '6', '7', '8'].map(column);
      const { editor } = reopen(
        prosemirrorJSONToYDoc(schema, doc({ type: 'columns', content: eight }, p()), FRAGMENT),
      );
      remove(1)(editor);
      expect(editor.state.doc.child(0).childCount).toBe(7);
      const node = editor.state.schema.nodeFromJSON(column('9'));
      editor.view.dispatch(editor.state.tr.insert(1, node));
      expect(editor.state.doc.child(0).childCount).toBe(7);
    });

    it('une seule colonne restante : affichée seule, rien d’ajouté', () => {
      const { state, content } = concurrent(
        doc({ type: 'columns', content: [column('a'), column('b'), column('c')] }, p()),
        remove(1),
        remove(6),
      );
      expect(content[0].content?.map((c) => texts(c))).toEqual([['c']]);
      const final = bothWrite(state, typeAt('c', 'C'), typeAt('c', 'D'));
      const [columns] = (final.editor.getJSON() as JSONContent).content ?? [];
      expect(columns.content).toHaveLength(1);
    });
  });

  it('marque qu’un bloc n’admet pas (texte d’un bloc de code) : retirée', () => {
    // Aucun geste ne le produit (changer le type d'un bloc le recrée dans le `Y.Doc`) ; un contenu
    // écrit ailleurs pourrait l'apporter.
    const ydoc = new Y.Doc();
    const block = new Y.XmlElement('codeBlock');
    const value = new Y.XmlText();
    value.insert(0, 'let a = 1;', { bold: true });
    block.insert(0, [value]);
    ydoc.getXmlFragment(FRAGMENT).insert(0, [block, new Y.XmlElement('paragraph')]);
    const { editor } = reopen(ydoc);
    expect(marksOf(editor, 'let a = 1;')).toEqual([]);
  });

  it('changer le type d’un bloc pendant qu’on le met en forme ailleurs : rien d’invalide', () => {
    // Écartée : le bloc converti est un nouvel élément du `Y.Doc`, la marque posée sur l'ancien
    // disparaît avec lui (aucun contenu refusé).
    for (const convert of [
      (e: Editor) => e.chain().setTextSelection(2).toggleCodeBlock().run(),
      (e: Editor) => e.chain().setTextSelection(2).toggleHeading({ level: 1 }).run(),
    ]) {
      concurrent(
        doc(p(text('abc'))),
        (e) => e.chain().setTextSelection({ from: 2, to: 3 }).toggleBold().run(),
        convert,
      );
    }
  });

  it('même marque, attributs différents (deux liens) : un seul gagne par lettre', () => {
    // Écartée : Yjs range une marque sous son nom, la dernière écriture l'emporte.
    concurrent(
      doc(p(text('abc'))),
      (e) => e.chain().setTextSelection({ from: 1, to: 3 }).setLink({ href: 'https://a.fr' }).run(),
      (e) => e.chain().setTextSelection({ from: 2, to: 4 }).setLink({ href: 'https://b.fr' }).run(),
    );
  });

  it('un contenu qui ne se complète pas (enfant refusé partout) n’est pas ajusté', () => {
    const tableRow = schema.nodes.tableRow;
    const content = Fragment.from(schema.nodes.paragraph.create());
    expect(fitContent(tableRow, null, content)).toBeNull();
    // Le résultat d'un ajustement est toujours valide.
    const list = fitContent(schema.nodes.bulletList, null, Fragment.empty)!;
    expect(() => list.check()).not.toThrow();
  });

  it('un nœud construit par son type (code de l’éditeur) garde le contrôle d’origine', () => {
    const editor = reopen(prosemirrorJSONToYDoc(schema, doc(p()), FRAGMENT)).editor;
    const { schema: own } = editor;
    expect(() => own.node(own.nodes.bulletList, null, [])).toThrow();
    expect(() => own.node('bulletList', null, [])).not.toThrow();
  });
});

describe('contenu inconnu (version plus récente) : lecture seule, rien d’effacé', () => {
  /** Toutes les écritures qu'un utilisateur ou un programme pourrait tenter. */
  const attempts: [string, (e: Editor) => unknown][] = [
    ['insertContentAt', (e) => e.commands.insertContentAt(1, 'x')],
    ['setContent', (e) => e.commands.setContent('<p>remplacé</p>')],
    ['deleteSelection', (e) => e.chain().selectAll().deleteSelection().run()],
    ['dispatch', (e) => e.view.dispatch(e.state.tr.insertText('brut', 1))],
    ['décoration', (e) => e.view.dispatch(e.state.tr.setDocAttribute('decorations', null))],
    ['annuler', (e) => e.commands.undo()],
  ];

  function future(build: (fragment: Y.XmlFragment) => void) {
    const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc')), p(text('def'))), FRAGMENT);
    build(ydoc.getXmlFragment(FRAGMENT));
    ydoc.getMap(DOC_ATTRS).set('decorations', { cover: 'x' });
    const before = Y.encodeStateAsUpdate(ydoc);
    const opened = open(ydoc);
    expect(opened.problems.length).toBeGreaterThan(0);
    // Les décorations de la page restent affichées.
    expect(opened.editor.state.doc.attrs.decorations).toEqual({ cover: 'x' });
    for (const [, attempt] of attempts) attempt(opened.editor);
    expect(opened.written).toEqual([]);
    expect(Y.encodeStateAsUpdate(ydoc)).toEqual(before);
    // Ce qui arrive d'un autre appareil s'affiche toujours.
    const remote = new Y.Doc();
    Y.applyUpdate(remote, before);
    const fragment = remote.getXmlFragment(FRAGMENT);
    ((fragment.get(fragment.length - 1) as Y.XmlElement).get(0) as Y.XmlText).insert(3, '!');
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)), REMOTE);
    expect(opened.editor.getText()).toContain('def!');
    expect(opened.written).toEqual([]);
    return opened;
  }

  it('nœud inconnu : non affiché, nommé', () => {
    const { problems, editor } = future((fragment) => {
      const block = new Y.XmlElement('futureBlock');
      const value = new Y.XmlText();
      value.insert(0, 'futur');
      block.insert(0, [value]);
      fragment.insert(1, [block]);
    });
    expect(problems[0]).toEqual({ kind: 'node', name: 'futureBlock' });
    expect(editor.getText()).toContain('abc');
  });

  it('marque inconnue : son texte reste affiché, sans elle ; marque nommée', () => {
    const { problems, editor } = future((fragment) =>
      ((fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText).format(0, 2, { futureMark: true }),
    );
    expect(problems).toEqual([{ kind: 'mark', name: 'futureMark' }]);
    expect(editor.getText()).toContain('abc');
    expect(marksOf(editor, 'ab')).toEqual([]);
  });

  it('conteneur inconnu autour de blocs connus', () => {
    const { problems } = future((fragment) => {
      const block = new Y.XmlElement('futureLayout');
      const inner = new Y.XmlElement('paragraph');
      const value = new Y.XmlText();
      value.insert(0, 'dedans');
      inner.insert(0, [value]);
      block.insert(0, [inner]);
      fragment.insert(0, [block]);
    });
    expect(problems[0]).toEqual({ kind: 'node', name: 'futureLayout' });
  });

  it('contenu connu qui ne se complète pas (paragraphe directement dans un tableau)', () => {
    const { problems } = future((fragment) => {
      const table = new Y.XmlElement('table');
      const inner = new Y.XmlElement('paragraph');
      table.insert(0, [inner]);
      fragment.insert(0, [table]);
    });
    expect(problems[0]).toEqual({ kind: 'node', name: 'table' });
  });

  it('contenu inconnu reçu après une saisie : l’annulation n’écrit plus rien', () => {
    const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc'))), FRAGMENT);
    const opened = reopen(ydoc);
    opened.editor.chain().setTextSelection(4).insertContent('xyz').run();
    expect(opened.editor.getText()).toBe('abcxyz');
    // Un autre appareil, d'une version plus récente, pose une marque inconnue.
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc));
    ((remote.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).get(0) as Y.XmlText).format(0, 1, {
      futureMark: true,
    });
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)), REMOTE);
    expect(opened.problems).toEqual([{ kind: 'mark', name: 'futureMark' }]);
    const before = Y.encodeStateAsUpdate(ydoc);
    const written = opened.written.length;
    opened.editor.commands.undo();
    expect(opened.written).toHaveLength(written);
    expect(Y.encodeStateAsUpdate(ydoc)).toEqual(before);
    expect(opened.editor.getText()).toBe('abcxyz');
  });

  it('marque inconnue : une transaction locale qui se dit venue de Yjs ne passe pas', () => {
    const { editor, written, ydoc } = (() => {
      const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc'))), FRAGMENT);
      ((ydoc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).get(0) as Y.XmlText).format(0, 2, {
        futureMark: true,
      });
      return { ydoc, ...open(ydoc) };
    })();
    const before = Y.encodeStateAsUpdate(ydoc);
    // Méta de `y-tiptap` sans `isChangeOrigin` (celle que pose `DocAttrsSync`), puis la méta de
    // `DocAttrsSync` sur une modification du texte : refusées toutes deux.
    editor.view.dispatch(editor.state.tr.insertText('x', 2).setMeta(ySyncPluginKey, {}));
    const docAttrs = editor.state.tr.insertText('y', 2);
    editor.state.plugins
      .filter((plugin) => (plugin as unknown as { key: string }).key.startsWith('inkoiDocAttrs'))
      .forEach((plugin) => docAttrs.setMeta(plugin, 'fromY'));
    editor.view.dispatch(docAttrs);
    expect(written).toEqual([]);
    expect(Y.encodeStateAsUpdate(ydoc)).toEqual(before);
    expect(editor.getText()).toBe('abc');
  });

  it('contenu que seul `y-tiptap` refuse (nœud en ligne à la racine) : garde verrouillée aussi', () => {
    const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc'))), FRAGMENT);
    const stray = new Y.XmlElement('hardBreak');
    ydoc.getXmlFragment(FRAGMENT).insert(1, [stray]);
    const opened = open(ydoc);
    expect(opened.problems).toEqual([
      { kind: 'other', message: 'Shared content does not fit the document schema' },
    ]);
    // Un autre appareil retire l'intrus : `y-tiptap` reprendrait ses écritures, la garde non.
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc));
    remote.getXmlFragment(FRAGMENT).delete(1, 1);
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)), REMOTE);
    const before = Y.encodeStateAsUpdate(ydoc);
    for (const [, attempt] of attempts) attempt(opened.editor);
    expect(opened.written).toEqual([]);
    expect(Y.encodeStateAsUpdate(ydoc)).toEqual(before);
  });

  it('insertion refusée sur une page saine : signalée, rien d’écrit, page toujours modifiable', () => {
    const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc'))), FRAGMENT);
    const opened = reopen(ydoc);
    expect(opened.editor.commands.insertContent({ type: 'futureBlock' })).toBe(false);
    expect(opened.refused.length).toBe(1);
    expect(opened.problems).toEqual([]);
    expect(opened.written).toEqual([]);
    opened.editor.chain().setTextSelection(4).insertContent('d').run();
    expect(opened.written.length).toBeGreaterThan(0);
    expect(allText(yDocToJson(ydoc))).toBe('abcd');
  });

  it('erreur du contrôle de TipTap : l’écriture se ferme aussi', () => {
    const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc'))), FRAGMENT);
    const before = Y.encodeStateAsUpdate(ydoc);
    const opened = reopen(ydoc);
    // Comme le filtre de `Collaboration` quand un document reçu échoue au `check()` : il pose
    // `isDisabled` puis émet l'erreur.
    (
      opened.editor.storage as unknown as { collaboration: { isDisabled: boolean } }
    ).collaboration.isDisabled = true;
    opened.editor.emit('contentError', {
      error: new Error('Invalid content'),
      editor: opened.editor,
      disableCollaboration: () => {},
    });
    expect(opened.problems).toEqual([{ kind: 'other', message: 'Invalid content' }]);
    for (const [, attempt] of attempts) attempt(opened.editor);
    expect(opened.written).toEqual([]);
    expect(Y.encodeStateAsUpdate(ydoc)).toEqual(before);
  });
});

describe('exports d’un texte marqué code et autre chose', () => {
  const content = (marks: JSONContent['marks']) =>
    doc(p(text('lancer '), { type: 'text', text: 'npm test', marks }));
  const withCode = (name: string) =>
    content([
      { type: 'code' },
      {
        type: name,
        ...(name === 'link' && { attrs: { href: 'https://inkoi.app' } }),
        ...(name === 'indexTerm' && { attrs: { entry: 'tests' } }),
      },
    ]);
  const codeOnly = content([{ type: 'code' }]);
  const word = async (value: JSONContent) => {
    const blob = await docxBlob(docToDocx('Doc', value));
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    return new TextDecoder().decode(files['word/document.xml']);
  };

  it.each(APPEARANCE)('%s + code s’exporte comme le code seul', async (name) => {
    expect(docToMarkdown('Doc', withCode(name))).toBe(docToMarkdown('Doc', codeOnly));
    expect(docToHtml('Doc', withCode(name))).toBe(docToHtml('Doc', codeOnly));
    expect(JSON.stringify(docToPdfDefinition('Doc', withCode(name)).content)).toBe(
      JSON.stringify(docToPdfDefinition('Doc', codeOnly).content),
    );
    expect(await word(withCode(name))).toBe(await word(codeOnly));
  });

  it('lien + code : le lien reste dans chaque export', async () => {
    const linked = withCode('link');
    expect(docToMarkdown('Doc', linked)).toContain('[`npm test`](https://inkoi.app)');
    expect(docToHtml('Doc', linked)).toContain(
      '<a href="https://inkoi.app"><code>npm test</code></a>',
    );
    expect(JSON.stringify(docToPdfDefinition('Doc', linked).content)).toContain(
      'https://inkoi.app',
    );
    expect(await word(linked)).toContain('npm test');
  });

  it('sans code, les marques restent', () => {
    const bold = content([{ type: 'bold' }, { type: 'italic' }]);
    expect(docToHtml('Doc', bold)).toContain('<em><strong>npm test</strong></em>');
  });

  it('JSON dérivé d’une fusion (sept colonnes, liste et tableau vides) : exporté sans perte', async () => {
    const merged = doc(
      { type: 'columns', content: ['1', '2', '3', '4', '5', '6', '7'].map(column) },
      { type: 'bulletList' },
      { type: 'table' },
      p(text('fin')),
    );
    const words = ['1', '2', '3', '4', '5', '6', '7', 'fin'];
    for (const out of [docToMarkdown('Doc', merged), docToHtml('Doc', merged), await word(merged)])
      for (const w of words) expect(out).toContain(w);
    expect(() => docToPdfDefinition('Doc', merged)).not.toThrow();
  });
});
