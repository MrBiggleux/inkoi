import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { docToHtml } from '@/features/export/html';
import { docToMarkdown } from '@/features/export/markdown';
import { docToPdfDefinition } from '@/features/export/pdf';
import { inlineToMarkdown } from '@/features/export/markdown';
import { selectionMarkdown } from '@/features/ai/aiText';
import { FRAGMENT } from './collab';
import { documentExtensions } from './extensions';
import { collaborationExtensions, compatibleMarks } from './sharedContent';
import { CHARACTER_MARKS, hasCharacterFormat, normalizeScripts } from './textMarks';

// Éditeurs détruits après chaque test (minuteurs de ProseMirror, voir blockFormat.test.ts).
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const open = (content: JSONContent | string) => {
  const editor = new Editor({ extensions: documentExtensions('page'), content });
  editors.push(editor);
  return editor;
};
const text = (value: string, marks?: JSONContent['marks']): JSONContent =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const doc = (...content: JSONContent[]): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content }],
});
/** Suites de texte du premier paragraphe, avec leurs marques (noms seuls). */
const runs = (e: Editor) =>
  ((e.getJSON() as JSONContent).content?.[0].content ?? []).map((n: JSONContent) => [
    n.text ?? n.type,
    (n.marks ?? []).map((m) => m.type as string),
  ]);

describe('exposant et indice', () => {
  it('l’un retire l’autre', () => {
    const e = open(doc(text('H2O')));
    e.chain().setTextSelection({ from: 2, to: 3 }).toggleSubscript().run();
    expect(runs(e)).toEqual([
      ['H', []],
      ['2', ['subscript']],
      ['O', []],
    ]);
    e.chain().setTextSelection({ from: 2, to: 3 }).toggleSuperscript().run();
    expect(runs(e)).toEqual([
      ['H', []],
      ['2', ['superscript']],
      ['O', []],
    ]);
    e.chain().setTextSelection({ from: 2, to: 3 }).toggleSuperscript().run();
    expect(runs(e)).toEqual([['H2O', []]]);
  });

  it('lus du HTML collé (balises et style de Word), sans prendre l’appel d’une note', () => {
    const e = open(
      '<p>m<sup>2</sup> H<sub>2</sub>O ' +
        '<span style="vertical-align: super">e</span><span style="vertical-align:sub">i</span>' +
        '<sup data-footnote="" data-content="[]">*</sup></p>',
    );
    // Un `<span style>` collé prend aussi la marque `textStyle` (vide) : sans objet ici.
    const shown = runs(e).map(([value, marks]) => [
      value,
      (marks as string[]).filter((m) => m !== 'textStyle'),
    ]);
    expect(shown).toEqual([
      ['m', []],
      ['2', ['superscript']],
      [' H', []],
      ['2', ['subscript']],
      ['O ', []],
      ['e', ['superscript']],
      ['i', ['subscript']],
      ['footnote', []],
    ]);
    expect(e.getHTML()).toContain('m<sup>2</sup> H<sub>2</sub>O');
  });

  it('relus du Markdown (`<sup>` et `<sub>` écrits par l’export)', () => {
    const e = open(doc(text('x')));
    e.commands.setContent('E = mc<sup>2</sup> et H<sub>2</sub>O', { contentType: 'markdown' });
    expect(runs(e)).toEqual([
      ['E = mc', []],
      ['2', ['superscript']],
      [' et H', []],
      ['2', ['subscript']],
      ['O', []],
    ]);
  });

  it('raccourcis : ⌘/Ctrl + Maj + A et ⌘/Ctrl + Maj + N', () => {
    const e = open(doc(text('x2')));
    e.commands.setTextSelection({ from: 2, to: 3 });
    // jsdom n'est pas macOS : « Mod » y vaut Ctrl. Maj donne la capitale, retrouvée par son code.
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'A', keyCode: 65, ctrlKey: true, shiftKey: true }),
    );
    expect(runs(e)).toEqual([
      ['x', []],
      ['2', ['superscript']],
    ]);
    e.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'N', keyCode: 78, ctrlKey: true, shiftKey: true }),
    );
    expect(runs(e)).toEqual([
      ['x', []],
      ['2', ['subscript']],
    ]);
  });
});

describe('effacer la mise en forme', () => {
  const link = { type: 'link', attrs: { href: 'https://exemple.fr' } };

  it('retire les marques de caractère, garde le lien', () => {
    const e = open(
      doc(
        text('tout', [
          { type: 'bold' },
          { type: 'italic' },
          { type: 'underline' },
          { type: 'strike' },
          { type: 'superscript' },
          { type: 'highlight', attrs: { color: '#ffe066' } },
          { type: 'textStyle', attrs: { color: '#e03e3e' } },
          link,
        ]),
        text(' code', [{ type: 'code' }]),
      ),
    );
    e.commands.selectAll();
    expect(hasCharacterFormat(e)).toBe(true);
    e.commands.clearFormatting();
    expect(runs(e)).toEqual([
      ['tout', ['link']],
      [' code', []],
    ]);
    expect(hasCharacterFormat(e)).toBe(false);
  });

  it('au curseur : la saisie suivante repart sans mise en forme', () => {
    const e = open(doc(text('gras', [{ type: 'bold' }, { type: 'subscript' }])));
    e.commands.setTextSelection(5);
    expect(hasCharacterFormat(e)).toBe(true);
    e.commands.clearFormatting();
    e.commands.insertContent('!');
    expect(runs(e)).toEqual([
      ['gras', ['subscript', 'bold']],
      ['!', []],
    ]);
  });

  it('au curseur dans un lien : le lien continue, le reste part', () => {
    const e = open(
      doc(
        text('lien gras', [
          { type: 'link', attrs: { href: 'https://exemple.fr' } },
          { type: 'bold' },
        ]),
      ),
    );
    e.commands.setTextSelection(5);
    e.commands.clearFormatting();
    e.commands.insertContent('X');
    expect(runs(e)).toEqual([
      ['lien', ['link', 'bold']],
      ['X', ['link']],
      [' gras', ['link', 'bold']],
    ]);
  });

  it('chaque marque nommée existe dans le schéma', () => {
    const e = open(doc(text('x')));
    for (const name of CHARACTER_MARKS) expect(e.schema.marks[name], name).toBeDefined();
  });
});

/** Raccourci envoyé à l'éditeur (« Mod » : Ctrl sous jsdom, qui n'est pas un Mac). */
const press = (e: Editor, key: string, mods: KeyboardEventInit = {}) =>
  e.view.someProp('handleKeyDown', (handle) =>
    handle(e.view, new KeyboardEvent('keydown', { key, ctrlKey: true, ...mods })),
  );

describe('deux appareils : exposant ici, indice là (relecture de la PR 529)', () => {
  const para = (): JSONContent => doc(text('x'), text('2'));
  // Comme l'application (`DocumentEditor.tsx`) : réparation à la lecture de la PR 534 comprise.
  const live = (ydoc: Y.Doc, errors: string[]) => {
    const e = new Editor({
      extensions: [
        ...documentExtensions('page', true),
        ...collaborationExtensions(ydoc, {
          onProblem: (problem) => errors.push(`illisible : ${JSON.stringify(problem)}`),
          onRefused: (error) => errors.push(`refusé : ${error.message}`),
        }),
      ],
      enableContentCheck: true,
      onContentError: ({ error }) => errors.push(error.message),
    });
    editors.push(e);
    return e;
  };

  it('la fusion s’ouvre sans erreur de contenu, et un clic la répare', () => {
    const schema = getSchema(documentExtensions('page', true));
    const base = prosemirrorJSONToYDoc(schema, para(), FRAGMENT);
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    Y.applyUpdate(a, Y.encodeStateAsUpdate(base));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(base));
    const errors: string[] = [];
    live(a, errors).chain().setTextSelection({ from: 2, to: 3 }).toggleSuperscript().run();
    live(b, errors).chain().setTextSelection({ from: 2, to: 3 }).toggleSubscript().run();
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    // Réouverture à froid du document fusionné.
    const cold = new Y.Doc();
    Y.applyUpdate(cold, Y.encodeStateAsUpdate(a));
    const e = live(cold, errors);
    expect(errors).toEqual([]);
    expect(() => e.state.doc.check()).not.toThrow();
    expect(e.isEditable).toBe(true);
    expect(runs(e)).toEqual([
      ['x', []],
      ['2', ['superscript', 'subscript']],
    ]);
    // Les deux boutons sont enfoncés ; un clic sur l'exposant n'en laisse qu'un.
    e.commands.setTextSelection({ from: 2, to: 3 });
    expect(e.isActive('superscript') && e.isActive('subscript')).toBe(true);
    e.commands.toggleSuperscript();
    expect(runs(e)).toEqual([
      ['x', []],
      ['2', ['subscript']],
    ]);
  });

  it('la réparation de la lecture (PR 534) garde l’exposant et l’indice ensemble', () => {
    const e = open(doc(text('x')));
    const { superscript, subscript, bold } = e.schema.marks;
    const both = [superscript.create(), subscript.create(), bold.create()];
    expect(compatibleMarks(both).map((m) => m.type.name)).toEqual([
      'superscript',
      'subscript',
      'bold',
    ]);
  });

  it('code ici, exposant là : le code seul, dans l’éditeur et dans les exports', () => {
    const schema = getSchema(documentExtensions('page', true));
    const base = prosemirrorJSONToYDoc(schema, para(), FRAGMENT);
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    Y.applyUpdate(a, Y.encodeStateAsUpdate(base));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(base));
    const errors: string[] = [];
    live(a, errors).chain().setTextSelection({ from: 2, to: 3 }).toggleCode().run();
    live(b, errors).chain().setTextSelection({ from: 2, to: 3 }).toggleSuperscript().run();
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    const cold = new Y.Doc();
    Y.applyUpdate(cold, Y.encodeStateAsUpdate(a));
    const e = live(cold, errors);
    expect(errors).toEqual([]);
    expect(e.isEditable).toBe(true);
    expect(runs(e)).toEqual([
      ['x', []],
      ['2', ['code']],
    ]);
    // Les exports, sur le JSON qui porte encore les deux (celui du cœur) : le code seul aussi.
    const merged = doc(text('x'), text('2', [{ type: 'code' }, { type: 'superscript' }]));
    expect(docToMarkdown('T', merged)).toContain('x`2`');
    expect(docToMarkdown('T', merged)).not.toContain('<sup>');
    expect(docToHtml('T', merged)).not.toContain('<sup>');
    expect(JSON.stringify(docToPdfDefinition('T', merged).content)).not.toContain('"sup":true');
  });

  it('les exports écrivent l’exposant seul', () => {
    const both = doc(text('x'), text('2', [{ type: 'superscript' }, { type: 'subscript' }]));
    expect(docToMarkdown('T', both)).toContain('x<sup>2</sup>');
    expect(docToMarkdown('T', both)).not.toContain('<sub>');
    expect(docToHtml('T', both)).toContain('x<sup>2</sup>');
    const pdf = JSON.stringify(docToPdfDefinition('T', both).content);
    expect(pdf).toContain('"sup":true');
    expect(pdf).not.toContain('"sub":true');
  });

  it('poser l’un retire l’autre, aussi par les raccourcis', () => {
    const e = open(doc(text('x2', [{ type: 'subscript' }])));
    e.commands.setTextSelection({ from: 2, to: 3 });
    press(e, 'A', { shiftKey: true, keyCode: 65 } as KeyboardEventInit);
    expect(runs(e)).toEqual([
      ['x', ['subscript']],
      ['2', ['superscript']],
    ]);
    press(e, 'N', { shiftKey: true, keyCode: 78 } as KeyboardEventInit);
    expect(runs(e)).toEqual([['x2', ['subscript']]]);
  });
});

describe('plusieurs cellules d’un tableau', () => {
  const cell = (value: string): JSONContent => ({
    type: 'tableCell',
    content: [{ type: 'paragraph', content: [text(value, [{ type: 'bold' }])] }],
  });
  const table = () =>
    open({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('a1'), cell('b1')] },
            { type: 'tableRow', content: [cell('a2'), cell('b2')] },
          ],
        },
      ],
    });
  /** Colonne a1, a2 sélectionnée (deux plages). */
  const selectColumn = (e: Editor) => {
    const cells: number[] = [];
    e.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell') cells.push(pos);
    });
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cells[0], cells[2])));
    expect(e.state.selection.ranges).toHaveLength(2);
  };
  const cells = (e: Editor) => {
    const out: [string, string[]][] = [];
    e.state.doc.descendants((node) => {
      if (node.isText) out.push([node.text!, node.marks.map((m) => m.type.name)]);
    });
    return out;
  };

  it('effacer la mise en forme : toute la colonne, pas la voisine', () => {
    const e = table();
    selectColumn(e);
    expect(hasCharacterFormat(e)).toBe(true);
    e.commands.clearFormatting();
    expect(cells(e)).toEqual([
      ['a1', []],
      ['b1', ['bold']],
      ['a2', []],
      ['b2', ['bold']],
    ]);
    expect(hasCharacterFormat(e)).toBe(false);
  });

  it('bouton « effacer » allumé si une seule des plages porte une marque', () => {
    const e = table();
    // Première colonne : a2 sans gras, a1 en gras. La sélection de a1 à a2 commence par la
    // plage de a2 (cellule de tête) : lire la seule première plage éteindrait le bouton.
    e.chain().setTextSelection({ from: 18, to: 20 }).unsetMark('bold').run();
    selectColumn(e);
    expect(cells(e)[2]).toEqual(['a2', []]);
    expect(
      e.state.doc.textBetween(
        e.state.selection.ranges[0].$from.pos,
        e.state.selection.ranges[0].$to.pos,
      ),
    ).toBe('a2');
    expect(hasCharacterFormat(e)).toBe(true);
  });

  it('changer la casse : toute la colonne, marques gardées', () => {
    const e = table();
    selectColumn(e);
    e.commands.setTextCase('upper');
    expect(cells(e).map(([value]) => value)).toEqual(['A1', 'b1', 'A2', 'b2']);
    expect(cells(e)[0][1]).toEqual(['bold']);
  });
});

describe('raccourcis : espace insécable, effacer la mise en forme', () => {
  it('⌘/Ctrl + Maj + Espace : espace insécable à la place de la sélection, marques gardées', () => {
    const e = open(doc(text('un mot', [{ type: 'bold' }])));
    e.commands.setTextSelection({ from: 3, to: 4 });
    press(e, ' ', { shiftKey: true });
    expect(e.getText()).toBe('un\u00a0mot');
    expect(runs(e)).toEqual([['un\u00a0mot', ['bold']]]);
  });

  it('⌘/Ctrl + Maj + M : effacer la mise en forme', () => {
    const e = open(doc(text('gras', [{ type: 'bold' }, { type: 'superscript' }])));
    e.commands.selectAll();
    // Maj donne « M » ; ProseMirror retrouve la touche « m » par son code, comme au clavier.
    press(e, 'M', { shiftKey: true, keyCode: 77 } as KeyboardEventInit);
    expect(runs(e)).toEqual([['gras', []]]);
  });
});

describe('Markdown : exposant et indice dans les deux sens', () => {
  const sample = () =>
    doc(
      text('E = mc'),
      text('2', [{ type: 'superscript' }]),
      text(' et H'),
      text('2', [{ type: 'bold' }, { type: 'subscript' }]),
      text('O, '),
      text('note', [{ type: 'italic' }, { type: 'superscript' }]),
      text(' et '),
      text('x', [{ type: 'link', attrs: { href: 'https://exemple.fr' } }, { type: 'subscript' }]),
    );
  const relu = (md: string) => {
    const e = open(doc(text('-')));
    e.commands.setContent(md, { contentType: 'markdown' });
    return runs(e);
  };
  const expected = [
    ['E = mc', []],
    ['2', ['superscript']],
    [' et H', []],
    ['2', ['bold', 'subscript']],
    ['O, ', []],
    ['note', ['italic', 'superscript']],
    [' et ', []],
    ['x', ['link', 'subscript']],
  ];
  const sorted = (r: ReturnType<typeof runs>) =>
    r.map(([value, marks]) => [value, [...(marks as string[])].sort()]);

  it('export Markdown puis relecture : rien ne se perd (gras, italique, lien dans la balise)', () => {
    const md = inlineToMarkdown(
      (sample().content![0].content ?? []) as Parameters<typeof inlineToMarkdown>[0],
    );
    expect(md).toContain('<sub>**2**</sub>');
    expect(sorted(relu(md))).toEqual(sorted(expected as ReturnType<typeof runs>));
  });

  it('gras autour de la balise, quand CommonMark le lit comme du gras', () => {
    // Au milieu d'un mot (`a**<sup>2</sup>**`), CommonMark ne voit pas de gras (« ** » suivi
    // d'une ponctuation) : c'est pourquoi l'export écrit la balise à l'extérieur.
    expect(sorted(relu('a **<sup>2</sup>**'))).toEqual([
      ['a ', []],
      ['2', ['bold', 'superscript']],
    ]);
  });

  it('actions de l’IA : la sélection part avec ses balises, la réponse les relit', () => {
    const e = open(sample());
    const md = selectionMarkdown(e, 0, e.state.doc.content.size);
    expect(md).toContain('mc<sup>2</sup>');
    expect(md).toMatch(/H<sub>\*\*2\*\*<\/sub>O|H\*\*<sub>2<\/sub>\*\*O/);
    expect(sorted(relu(md))).toEqual(sorted(expected as ReturnType<typeof runs>));
  });
});

describe('bullet journal : les raccourcis de l’exposant et de l’indice n’y font rien d’autre', () => {
  it('dans une entrée, ⌘/Ctrl + Maj + A pose l’exposant sans migrer l’entrée', () => {
    const e = open({
      type: 'doc',
      content: [
        {
          type: 'bulletLog',
          content: [
            {
              type: 'bulletEntry',
              attrs: { kind: 'task', state: 'open', mark: 'none' },
              content: [{ type: 'paragraph', content: [text('tâche')] }],
            },
          ],
        },
      ],
    });
    e.commands.setTextSelection({ from: 4, to: 6 });
    press(e, 'A', { shiftKey: true, keyCode: 65 } as KeyboardEventInit);
    press(e, 'N', { shiftKey: true, keyCode: 78 } as KeyboardEventInit);
    const json = JSON.stringify(e.getJSON());
    expect(json).toContain('"state":"open"');
    expect(json).toContain('"subscript"');
  });
});

describe('au curseur : passer de l’indice à l’exposant et inversement', () => {
  const typeAt = (content: JSONContent, pos: number, toggle: (e: Editor) => void) => {
    const e = open(content);
    e.commands.setTextSelection(pos);
    toggle(e);
    e.commands.insertContent('x');
    return { e, at: runs(e) };
  };

  it('dans un indice, l’exposant remplace l’indice pour la saisie suivante', () => {
    const { e, at } = typeAt(doc(text('H2O', [{ type: 'subscript' }])), 3, (e) =>
      e.commands.toggleSuperscript(),
    );
    expect(at).toEqual([
      ['H2', ['subscript']],
      ['x', ['superscript']],
      ['O', ['subscript']],
    ]);
    expect(e.isActive('subscript')).toBe(false);
  });

  it('dans un exposant, l’indice remplace l’exposant', () => {
    const { at } = typeAt(doc(text('mc2', [{ type: 'superscript' }])), 3, (e) =>
      e.commands.toggleSubscript(),
    );
    expect(at).toEqual([
      ['mc', ['superscript']],
      ['x', ['subscript']],
      ['2', ['superscript']],
    ]);
  });

  it('une troisième marque reste, et la même commande retire la marque', () => {
    const bold = doc(text('ab', [{ type: 'subscript' }, { type: 'bold' }]));
    expect(typeAt(bold, 2, (e) => e.commands.toggleSuperscript()).at).toEqual([
      ['a', ['subscript', 'bold']],
      ['x', ['superscript', 'bold']],
      ['b', ['subscript', 'bold']],
    ]);
    expect(typeAt(bold, 2, (e) => e.commands.toggleSubscript()).at).toEqual([
      ['a', ['subscript', 'bold']],
      ['x', ['bold']],
      ['b', ['subscript', 'bold']],
    ]);
  });
});

describe('collage : exposant et indice emboîtés', () => {
  // ProseMirror crée un `ClipboardEvent` pour coller du HTML (`pasteHTML`) ; jsdom n'en a pas.
  (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {};

  it('le plus intérieur gagne, rien ne porte les deux', () => {
    const e = open(doc(text('-')));
    e.commands.selectAll();
    e.view.pasteHTML(
      '<p>x<sup>a<sub>i</sub>b</sup> <span style="vertical-align: sub">c<sup>d</sup></span></p>',
    );
    expect(runs(e)).toEqual([
      ['x', []],
      ['a', ['superscript']],
      ['i', ['subscript']],
      ['b', ['superscript']],
      [' ', []],
      ['c', ['subscript']],
      ['d', ['superscript']],
    ]);
  });

  it('sans emboîtement, le HTML collé est rendu tel quel', () => {
    const html = '<p>m<sup>2</sup> <b>gras</b> <sup data-footnote="">*</sup></p>';
    expect(normalizeScripts(html)).toBe(html);
    expect(normalizeScripts('<p>rien</p>')).toBe('<p>rien</p>');
  });
});

describe('sélection à cheval sur deux colonnes (garde et greffon des colonnes de la PR 535)', () => {
  const column = (value: string): JSONContent => ({
    type: 'column',
    content: [{ type: 'paragraph', content: [text(value, [{ type: 'bold' }])] }],
  });
  /** Éditeur branché comme l'application, sur « aaa » | « bbb » en gras. */
  const columns = () => {
    const schema = getSchema(documentExtensions('page', true));
    const ydoc = prosemirrorJSONToYDoc(
      schema,
      {
        type: 'doc',
        content: [
          { type: 'columns', content: [column('aaa'), column('bbb')] },
          { type: 'paragraph' },
        ],
      },
      FRAGMENT,
    );
    const errors: string[] = [];
    const e = new Editor({
      extensions: [
        ...documentExtensions('page', true),
        ...collaborationExtensions(ydoc, {
          onProblem: (problem) => errors.push(`illisible : ${JSON.stringify(problem)}`),
          onRefused: (error) => errors.push(`refusé : ${error.message}`),
        }),
      ],
    });
    editors.push(e);
    // Du milieu de « aaa » au milieu de « bbb ».
    e.commands.setTextSelection({ from: 4, to: 11 });
    return { e, errors };
  };
  const cols = (e: Editor) =>
    (e.getJSON().content?.[0].content ?? []).map((c: JSONContent) =>
      (c.content?.[0].content ?? []).map((n: JSONContent) => [
        n.text,
        (n.marks ?? []).map((m) => m.type as string),
      ]),
    );

  it('effacer la mise en forme : deux colonnes gardées, le gras retiré de la sélection seule', () => {
    const { e, errors } = columns();
    expect(e.commands.clearFormatting()).toBe(true);
    expect(cols(e)).toEqual([
      [
        ['a', ['bold']],
        ['aa', []],
      ],
      [
        ['b', []],
        ['bb', ['bold']],
      ],
    ]);
    expect(errors).toEqual([]);
    expect(e.isEditable).toBe(true);
  });

  it('changer la casse : deux colonnes gardées, marques gardées', () => {
    const { e, errors } = columns();
    expect(e.commands.setTextCase('upper')).toBe(true);
    expect(cols(e)).toEqual([[['aAA', ['bold']]], [['Bbb', ['bold']]]]);
    expect(errors).toEqual([]);
  });
});
