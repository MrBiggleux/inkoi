import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { docToDocx, docxBlob } from '@/features/export/docx';
import { docToHtml } from '@/features/export/html';
import { docToMarkdown } from '@/features/export/markdown';
import { docToPdfDefinition } from '@/features/export/pdf';
import { FRAGMENT, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { collaborationExtensions } from './sharedContent';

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
  /** Erreurs de contenu : `y-tiptap` (`onInvalidContent`) et `check()` de TipTap. */
  errors: string[];
  /** Mises à jour écrites par l'éditeur dans le `Y.Doc` (pas celles reçues). */
  written: Uint8Array[];
}

const REMOTE = 'autre appareil';

/** Ouvre un éditeur sur le `Y.Doc`, comme `DocumentEditor`. */
function open(ydoc: Y.Doc): Opened {
  const errors: string[] = [];
  const written: Uint8Array[] = [];
  ydoc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== REMOTE) written.push(update);
  });
  const editor = new Editor({
    extensions: [
      ...documentExtensions('page', true),
      ...collaborationExtensions(ydoc, (error) => errors.push(error.message)),
    ],
    enableContentCheck: true,
    onContentError: ({ error }) => errors.push(error.message),
  });
  editors.push(editor);
  return { editor, errors, written };
}

/** Deux appareils partis du même document, chacun avec son éditeur. */
function twoDevices(base: JSONContent): [Opened & { ydoc: Y.Doc }, Opened & { ydoc: Y.Doc }] {
  const start = Y.encodeStateAsUpdate(prosemirrorJSONToYDoc(schema, base, FRAGMENT));
  const device = () => {
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, start);
    return { ydoc, ...open(ydoc) };
  };
  return [device(), device()];
}

/** État fusionné des deux appareils, sans éditeur ouvert dessus. */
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
  expect(opened.errors).toEqual([]);
  expect(opened.editor.isEditable).toBe(true);
  expect(() => opened.editor.state.doc.check()).not.toThrow();
  expect(opened.written).toEqual([]);
  expect(json(ydoc)).toBe(before);
  return opened;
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

const marksOf = (editor: Editor, value: string): string[] => {
  let found: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isText && node.text === value) found = node.marks.map((m) => m.type.name);
  });
  return found;
};

/** Gestes de la barre de mise en forme, une marque chacun. */
const GESTURES: Record<string, (editor: Editor) => boolean> = {
  bold: (e) => e.commands.toggleBold(),
  italic: (e) => e.commands.toggleItalic(),
  underline: (e) => e.commands.toggleUnderline(),
  strike: (e) => e.commands.toggleStrike(),
  highlight: (e) => e.commands.toggleHighlight({ color: '#fff59d' }),
  textStyle: (e) => e.commands.setColor('#c62828'),
  link: (e) => e.commands.setLink({ href: 'https://inkoi.app' }),
  indexTerm: (e) => e.commands.setMark('indexTerm', { entry: 'phare', sub: null }),
};

/** Marques que le code exclut, lues dans le schéma : une marque ajoutée plus tard y entre. */
const excludedByCode = Object.values(schema.marks)
  .filter((m) => m.name !== 'code' && schema.marks.code.excludes(m))
  .map((m) => m.name);

describe('marques : code ici, une autre marque là', () => {
  it('chaque marque que le code exclut a son geste', () => {
    expect(excludedByCode.length).toBeGreaterThan(0);
    expect(Object.keys(GESTURES).sort()).toEqual([...excludedByCode].sort());
  });

  it.each(excludedByCode)('%s + code : la page reste modifiable, le code l’emporte', (name) => {
    const base = doc(p(text('le '), text('phare')), p(text('suite')));
    const [a, b] = twoDevices(base);
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).run();
    expect(GESTURES[name](a.editor)).toBe(true);
    b.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
    const both = merged(a.ydoc, b.ydoc);
    // Le `Y.Doc` garde les deux marques : rien n'est perdu ni réécrit à la fusion.
    expect(json(both)).toContain(`"type":"${name}"`);
    const { editor } = reopen(both);
    expect(texts(editor.state.doc)).toEqual(['le ', 'phare', 'suite']);
    expect(marksOf(editor, 'phare')).toEqual(['code']);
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
    const [a, b] = twoDevices(doc(p(text('le phare')), p(text('suite'))));
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleBold().run();
    b.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
    const both = merged(a.ydoc, b.ydoc);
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
    expect(texts(repaired!).join('')).toBe('l-e phare');
    expect(repaired?.content?.at(-1)?.marks?.map((m) => m.type)).toEqual(['code']);
  });

  it('deux appareils qui modifient le bloc réparé convergent sans va-et-vient', () => {
    const [a, b] = twoDevices(doc(p(text('le phare'))));
    a.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleBold().run();
    b.editor.chain().setTextSelection({ from: 4, to: 9 }).toggleCode().run();
    const state = Y.encodeStateAsUpdate(merged(a.ydoc, b.ydoc));
    const device = () => {
      const ydoc = new Y.Doc();
      Y.applyUpdate(ydoc, state, REMOTE);
      return { ydoc, ...reopen(ydoc) };
    };
    const [c, d] = [device(), device()];
    c.editor.chain().setTextSelection(1).insertContent('A').run();
    d.editor.chain().setTextSelection(9).insertContent('D').run();
    const fromC = Y.encodeStateAsUpdate(c.ydoc);
    const fromD = Y.encodeStateAsUpdate(d.ydoc);
    const writtenBefore = [c.written.length, d.written.length];
    // Chacun reçoit l'autre, éditeur ouvert : aucun n'écrit en réponse.
    Y.applyUpdate(c.ydoc, fromD, REMOTE);
    Y.applyUpdate(d.ydoc, fromC, REMOTE);
    expect([c.written.length, d.written.length]).toEqual(writtenBefore);
    expect(json(c.ydoc)).toBe(json(d.ydoc));
    expect(c.editor.getJSON()).toEqual(d.editor.getJSON());
    expect(texts(c.editor.state.doc).join('')).toBe('Ale phareD');
    const { editor } = reopen(merged(c.ydoc, d.ydoc));
    expect(editor.getJSON()).toEqual(c.editor.getJSON());
  });

  it('une version d’avant la correction (gras et code enregistrés ensemble) se rouvre', () => {
    // Contenu tel qu'une fusion l'a laissé, puis remis en place depuis l'historique : le cœur
    // l'écrit dans le `Y.Doc` sans le changer.
    const version = doc(
      p({ type: 'text', text: 'commande', marks: [{ type: 'bold' }, { type: 'code' }] }),
    );
    const ydoc = prosemirrorJSONToYDoc(schema, version, FRAGMENT);
    const { editor } = reopen(ydoc);
    expect(marksOf(editor, 'commande')).toEqual(['code']);
  });
});

describe('conteneurs : deux suppressions ou changements faits chacun de son côté', () => {
  /** Supprime le nœud qui commence à `pos`. */
  const remove = (pos: number) => (editor: Editor) => {
    const node = editor.state.doc.nodeAt(pos)!;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
  };
  const item = (value: string): JSONContent => ({ type: 'listItem', content: [p(text(value))] });
  const cell = (value: string): JSONContent => ({
    type: 'tableRow',
    content: [{ type: 'tableCell', content: [p(text(value))] }],
  });
  const column = (value: string): JSONContent => ({ type: 'column', content: [p(text(value))] });

  /** Deux gestes, fusion, réouverture : le document repart modifiable, sans texte perdu. */
  function run(
    base: JSONContent,
    onA: (e: Editor) => void,
    onB: (e: Editor) => void,
  ): JSONContent[] {
    const [a, b] = twoDevices(base);
    onA(a.editor);
    onB(b.editor);
    const both = merged(a.ydoc, b.ydoc);
    const kept = texts(yDocToJson(both));
    const { editor } = reopen(both);
    expect(texts(editor.state.doc)).toEqual(kept);
    return editor.getJSON().content ?? [];
  }

  it.each([
    ['liste', { type: 'bulletList', content: [item('a'), item('b')] }, 'bulletList', 6],
    [
      'liste de tâches',
      {
        type: 'taskList',
        content: ['a', 'b'].map((v) => ({ type: 'taskItem', content: [p(text(v))] })),
      },
      'taskList',
      6,
    ],
    ['citation', { type: 'blockquote', content: [p(text('a')), p(text('b'))] }, 'blockquote', 4],
    ['encadré', { type: 'callout', content: [p(text('a')), p(text('b'))] }, 'callout', 4],
    ['tableau', { type: 'table', content: [cell('a'), cell('b')] }, 'table', 8],
  ] as [string, JSONContent, string, number][])(
    '%s vidé par les deux appareils : rempli d’un bloc vide',
    (_, block, type, second) => {
      const content = run(doc(block, p()), remove(1), remove(second));
      expect(content[0].type).toBe(type);
      expect(texts(content[0])).toEqual([]);
      expect(content[0].content?.length).toBe(1);
    },
  );

  it('tableau vidé : une ligne avec une cellule où écrire', () => {
    const [table] = run(
      doc({ type: 'table', content: [cell('a'), cell('b')] }, p()),
      remove(1),
      remove(8),
    );
    expect(table.content?.[0]).toMatchObject({
      type: 'tableRow',
      content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }],
    });
  });

  it('colonnes réduites à une : une seconde colonne vide s’ajoute', () => {
    const [columns] = run(
      doc({ type: 'columns', content: [column('a'), column('b'), column('c')] }, p()),
      remove(1),
      remove(6),
    );
    expect(columns.content?.map((c) => texts(c))).toEqual([['c'], []]);
  });

  it('une septième colonne rejoint la sixième', () => {
    const five = ['1', '2', '3', '4', '5'].map(column);
    const add = (at: 'start' | 'end', value: string) => (editor: Editor) => {
      const node = editor.state.schema.nodeFromJSON(column(value));
      const pos = at === 'start' ? 1 : editor.state.doc.child(0).nodeSize - 1;
      editor.view.dispatch(editor.state.tr.insert(pos, node));
    };
    const [columns] = run(
      doc({ type: 'columns', content: five }, p()),
      add('end', 'A'),
      add('start', 'B'),
    );
    expect(columns.content).toHaveLength(6);
    expect(columns.content?.map((c) => texts(c).join(''))).toEqual(['B', '1', '2', '3', '4', '5A']);
  });

  it('élément de liste sans paragraphe en tête : un paragraphe vide s’ajoute avant', () => {
    const [list] = run(
      doc(
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [p(text('a')), p(text('b'))] }],
        },
        p(),
      ),
      remove(2),
      (e) => e.chain().setTextSelection(7).setNode('heading', { level: 2 }).run(),
    );
    expect(list.content?.[0].content?.map((n) => n.type)).toEqual(['paragraph', 'heading']);
    expect(texts(list)).toEqual(['b']);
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
      run(
        doc(p(text('abc'))),
        (e) => e.chain().setTextSelection({ from: 2, to: 3 }).toggleBold().run(),
        convert,
      );
    }
  });

  it('même marque, attributs différents (deux liens) : un seul gagne par lettre', () => {
    // Écartée : Yjs range une marque sous son nom, la dernière écriture l'emporte.
    run(
      doc(p(text('abc'))),
      (e) => e.chain().setTextSelection({ from: 1, to: 3 }).setLink({ href: 'https://a.fr' }).run(),
      (e) => e.chain().setTextSelection({ from: 2, to: 4 }).setLink({ href: 'https://b.fr' }).run(),
    );
  });
});

describe('contenu inconnu (version plus récente) : lecture seule, rien d’effacé', () => {
  function future(build: (fragment: Y.XmlFragment) => void) {
    const ydoc = prosemirrorJSONToYDoc(schema, doc(p(text('abc')), p(text('def'))), FRAGMENT);
    build(ydoc.getXmlFragment(FRAGMENT));
    const before = ydoc.getXmlFragment(FRAGMENT).toJSON();
    const opened = open(ydoc);
    expect(opened.errors.length).toBeGreaterThan(0);
    expect(opened.editor.isEditable).toBe(false);
    // Une saisie ne passe pas : le `Y.Doc` reste celui de la version plus récente.
    opened.editor.commands.insertContentAt(1, 'x');
    expect(opened.written).toEqual([]);
    expect(ydoc.getXmlFragment(FRAGMENT).toJSON()).toBe(before);
  }

  it('nœud inconnu', () => {
    future((fragment) => {
      const block = new Y.XmlElement('futureBlock');
      const value = new Y.XmlText();
      value.insert(0, 'futur');
      block.insert(0, [value]);
      fragment.insert(1, [block]);
    });
  });

  it('marque inconnue', () => {
    future((fragment) =>
      ((fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText).format(0, 2, { futureMark: true }),
    );
  });

  it('conteneur inconnu autour de blocs connus', () => {
    future((fragment) => {
      const block = new Y.XmlElement('futureLayout');
      const inner = new Y.XmlElement('paragraph');
      const value = new Y.XmlText();
      value.insert(0, 'dedans');
      inner.insert(0, [value]);
      block.insert(0, [inner]);
      fragment.insert(0, [block]);
    });
  });
});

describe('exports d’un texte marqué code et autre chose', () => {
  const content = (marks: JSONContent['marks']) =>
    doc(p(text('lancer '), { type: 'text', text: 'npm test', marks }));
  const both = (name: string) =>
    content([
      { type: 'code' },
      { type: name, ...(name === 'link' && { attrs: { href: 'https://inkoi.app' } }) },
    ]);
  const codeOnly = content([{ type: 'code' }]);

  it.each(excludedByCode)('%s + code s’exporte comme le code seul', async (name) => {
    expect(docToMarkdown('Doc', both(name))).toBe(docToMarkdown('Doc', codeOnly));
    expect(docToHtml('Doc', both(name))).toBe(docToHtml('Doc', codeOnly));
    expect(JSON.stringify(docToPdfDefinition('Doc', both(name)).content)).toBe(
      JSON.stringify(docToPdfDefinition('Doc', codeOnly).content),
    );
    const word = async (value: JSONContent) => {
      const files = unzipSync(
        new Uint8Array(await (await docxBlob(docToDocx('Doc', value))).arrayBuffer()),
      );
      return new TextDecoder().decode(files['word/document.xml']);
    };
    expect(await word(both(name))).toBe(await word(codeOnly));
  });

  it('sans code, les marques restent', () => {
    const bold = content([{ type: 'bold' }, { type: 'italic' }]);
    expect(docToHtml('Doc', bold)).toContain('<em><strong>npm test</strong></em>');
  });
});
