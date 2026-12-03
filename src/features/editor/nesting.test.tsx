// Imbrications : la carte de lien posée à la place de son lien, à toute profondeur, et un bloc
// inséré, déposé ou déplacé dans le conteneur du curseur (encadré, bloc dépliant, citation, élément
// de liste, colonne, cellule) plutôt qu'« après le bloc de premier niveau ».
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      linkPreview: vi.fn(async (url: string) => ({ url, title: 'Titre du site' })),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { documentExtensions } from './extensions';
import { insertById, insertTableSized } from './insertBlocks';
import { runSlash, slashItems, wrapBlockAt } from './slashCommands';
import { EditorLinkHover } from './LinkTools';
import { linkPreviewToParagraph } from './linkLayout';
import { normalizePm } from './collab';

const DEV = 'https://dev.exemple.org/library';
const p = (text = ''): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
const link = (text: string, href: string): JSONContent => ({
  type: 'text',
  text,
  marks: [{ type: 'link', attrs: { href } }],
});
const linkParagraph = (text: string, href: string): JSONContent => ({
  type: 'paragraph',
  content: [link(text, href)],
});
const task = (...content: JSONContent[]): JSONContent => ({
  type: 'taskItem',
  attrs: { checked: false },
  content,
});
const tasks = (...content: JSONContent[]): JSONContent => ({ type: 'taskList', content });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

/** Plan d'un document : `type(enfants)`, le texte des blocs de texte entre guillemets. */
const outline = (node: PMNode): string =>
  node.isTextblock
    ? `${node.type.name}${node.textContent ? `"${node.textContent}"` : ''}`
    : node.isLeaf
      ? node.type.name
      : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;
const tops = (editor: Editor) =>
  Array.from({ length: editor.state.doc.childCount }, (_, i) => outline(editor.state.doc.child(i)));

/** Curseur à la fin (ou à `offset`) du premier bloc de texte dont le texte est `text`. */
function cursorIn(editor: Editor, text: string, offset?: number) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === text)
      at = pos + 1 + (offset ?? node.content.size);
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  return at;
}

const editors: Editor[] = [];
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  editors.splice(0).forEach((editor) => editor.destroy());
});

/** Éditeur monté avec la bulle des liens, comme dans la page. */
async function mount(content: JSONContent) {
  const editor = new Editor({ extensions: documentExtensions('D'), content });
  editors.push(editor);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await act(async () =>
    root.render(
      <>
        <EditorContent editor={editor} />
        <EditorLinkHover editor={editor} />
      </>,
    ),
  );
  // La bulle s'attache à la vue une fois l'éditeur créé.
  for (let i = 0; i < 40 && !editor.isInitialized; i++)
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  return { editor, host };
}

/** Survole le lien `text`, attend sa bulle et clique son action d'aperçu (quel que soit son nom). */
async function showPreview(host: HTMLElement, text: string) {
  const anchor = [...host.querySelectorAll<HTMLAnchorElement>('a[href]')].find(
    (a) => a.textContent === text,
  )!;
  const find = () =>
    [...document.querySelectorAll<HTMLButtonElement>('.floating-link button')].find((b) =>
      /Afficher en aperçu|Transformer en carte/.test(b.textContent ?? ''),
    );
  await act(async () => void anchor.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  // La bulle s'ouvre après un délai de survol.
  for (let i = 0; i < 40 && !find(); i++)
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
  await act(async () => find()!.click());
}

/** La page de la capture : des liens seuls dans des tâches de second niveau, la liste en fin de page. */
const checklist = () =>
  doc(
    p('Checklist'),
    tasks(
      task(p('Create release branch')),
      task(
        p('Check the application is starting and available'),
        tasks(
          task(linkParagraph('Library (DEV)', DEV)),
          task(linkParagraph('Library (STAGING)', 'https://staging.exemple.org/library')),
        ),
      ),
      task(p('Deploy Azure Functions')),
    ),
  );

describe('carte de lien : posée à la place de son lien', () => {
  it('lien seul dans une tâche de second niveau : la carte est dans la tâche, rien en fin de document', async () => {
    const { editor, host } = await mount(checklist());
    await showPreview(host, 'Library (DEV)');
    expect(tops(editor)).toEqual([
      'paragraph"Checklist"',
      'taskList(' +
        'taskItem(paragraph"Create release branch") ' +
        'taskItem(paragraph"Check the application is starting and available" taskList(' +
        // La tâche garde son premier paragraphe, vidé (le schéma l'exige) ; la carte le suit.
        'taskItem(paragraph linkPreview) ' +
        'taskItem(paragraph"Library (STAGING)"))) ' +
        'taskItem(paragraph"Deploy Azure Functions"))',
      // Le paragraphe que l'éditeur garde en fin de document, et rien d'autre.
      'paragraph',
    ]);
    // Le texte du lien n'est pas perdu : il devient le titre de la carte.
    let card: PMNode | null = null;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'linkPreview') card = node;
    });
    expect(card!.attrs).toMatchObject({ url: DEV, title: 'Library (DEV)' });
    expect(editor.state.doc.check()).toBeUndefined();
  });

  it('retour au texte : le lien revient dans sa tâche, le document comme avant', async () => {
    const { editor, host } = await mount(checklist());
    // Sans le paragraphe vide que l'éditeur ajoute en fin de document à la première modification.
    const content = () => {
      const json = normalizePm(editor.getJSON()) as JSONContent;
      return (json.content ?? []).filter((node) => node.type !== 'paragraph' || node.content);
    };
    const before = content();
    await showPreview(host, 'Library (DEV)');
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'linkPreview') at = pos;
    });
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    expect(linkPreviewToParagraph(editor)).toBe(true);
    expect(content()).toEqual(before);
  });

  it('lien entouré de texte, dans une tâche : la carte suit le paragraphe, dans la tâche ; le texte reste', async () => {
    const { editor, host } = await mount(
      doc(
        tasks(
          task(
            p('Compile'),
            tasks(
              task({
                type: 'paragraph',
                content: [{ type: 'text', text: 'DB : ' }, link('portail', DEV)],
              }),
            ),
          ),
          task(p('Suite')),
        ),
        p('Fin'),
      ),
    );
    await showPreview(host, 'portail');
    expect(tops(editor)).toEqual([
      'taskList(taskItem(paragraph"Compile" taskList(taskItem(paragraph"DB : portail" linkPreview))) ' +
        'taskItem(paragraph"Suite"))',
      'paragraph"Fin"',
    ]);
  });

  const wrappers: [string, (inner: JSONContent) => JSONContent, (inner: string) => string][] = [
    ['encadré', (x) => ({ type: 'callout', content: [x] }), (x) => `callout(${x})`],
    [
      'bloc dépliant',
      (x) => ({
        type: 'details',
        attrs: { open: true },
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
          { type: 'detailsContent', content: [x] },
        ],
      }),
      (x) => `details(detailsSummary"Titre" detailsContent(${x}))`,
    ],
    ['citation', (x) => ({ type: 'blockquote', content: [x] }), (x) => `blockquote(${x})`],
    [
      'puce',
      (x) => ({ type: 'bulletList', content: [{ type: 'listItem', content: [x] }] }),
      (x) => `bulletList(listItem(${x}))`,
    ],
    [
      'cellule',
      (x) => ({
        type: 'table',
        content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [x] }] }],
      }),
      (x) => `table(tableRow(tableCell(${x})))`,
    ],
  ];

  it.each(wrappers)('lien entouré de texte, dans %s : la carte y reste', async (_, wrap, shape) => {
    const { editor, host } = await mount(
      doc(
        wrap({ type: 'paragraph', content: [{ type: 'text', text: 'Voir ' }, link('ici', DEV)] }),
        p('Fin'),
      ),
    );
    await showPreview(host, 'ici');
    expect(tops(editor)).toEqual([shape('paragraph"Voir ici" linkPreview'), 'paragraph"Fin"']);
  });

  it('lien seul dans un encadré lui-même dans un bloc dépliant : la carte remplace le paragraphe', async () => {
    const { editor, host } = await mount(
      doc(
        wrappers[1][1]({ type: 'callout', content: [p('Avant'), linkParagraph('Mon lien', DEV)] }),
        p('Fin'),
      ),
    );
    await showPreview(host, 'Mon lien');
    expect(tops(editor)).toEqual([
      wrappers[1][2]('callout(paragraph"Avant" linkPreview)'),
      'paragraph"Fin"',
    ]);
  });

  it('lien dans le titre d’un bloc dépliant fermé : la carte entre dans son contenu, qui s’ouvre', async () => {
    const { editor, host } = await mount(
      doc(
        {
          type: 'details',
          attrs: { open: false },
          content: [
            { type: 'detailsSummary', content: [link('Titre lié', DEV)] },
            { type: 'detailsContent', content: [p('Contenu')] },
          ],
        },
        p('Fin'),
      ),
    );
    await showPreview(host, 'Titre lié');
    expect(tops(editor)).toEqual([
      'details(detailsSummary"Titre lié" detailsContent(linkPreview paragraph"Contenu"))',
      'paragraph"Fin"',
    ]);
    expect(editor.state.doc.child(0).attrs.open).toBe(true);
  });
});

// --- Insertion dans le conteneur du curseur ---------------------------------------------------

type Wrap = [
  name: string,
  wrap: (inner: JSONContent) => JSONContent,
  shape: (inner: string) => string,
];
const details = (...content: JSONContent[]): JSONContent => ({
  type: 'details',
  attrs: { open: true },
  content: [
    { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
    { type: 'detailsContent', content },
  ],
});
const callout = (...content: JSONContent[]): JSONContent => ({ type: 'callout', content });
const CONTAINERS: Wrap[] = [
  ['un encadré', (x) => callout(x), (x) => `callout(${x})`],
  [
    'un bloc dépliant',
    (x) => details(x),
    (x) => `details(detailsSummary"Titre" detailsContent(${x}))`,
  ],
  ['une citation', (x) => ({ type: 'blockquote', content: [x] }), (x) => `blockquote(${x})`],
  [
    'une puce',
    (x) => ({ type: 'bulletList', content: [{ type: 'listItem', content: [x] }] }),
    (x) => `bulletList(listItem(${x}))`,
  ],
  [
    'un numéro',
    (x) => ({ type: 'orderedList', content: [{ type: 'listItem', content: [x] }] }),
    (x) => `orderedList(listItem(${x}))`,
  ],
  ['une tâche', (x) => tasks(task(x)), (x) => `taskList(taskItem(${x}))`],
  [
    'une colonne',
    (x) => ({
      type: 'columns',
      content: [
        { type: 'column', content: [x] },
        { type: 'column', content: [p('B')] },
      ],
    }),
    (x) => `columns(column(${x}) column(paragraph"B"))`,
  ],
  [
    'une cellule',
    (x) => ({
      type: 'table',
      content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [x] }] }],
    }),
    (x) => `table(tableRow(tableCell(${x})))`,
  ],
  // Deux et trois niveaux.
  [
    'un bloc dépliant dans un encadré',
    (x) => callout(p('E'), details(x)),
    (x) => `callout(paragraph"E" details(detailsSummary"Titre" detailsContent(${x})))`,
  ],
  [
    'un encadré dans un bloc dépliant',
    (x) => details(callout(x)),
    (x) => `details(detailsSummary"Titre" detailsContent(callout(${x})))`,
  ],
  [
    'une tâche dans un encadré dans un bloc dépliant',
    (x) => details(callout(p('E'), tasks(task(x)))),
    (x) =>
      `details(detailsSummary"Titre" detailsContent(callout(paragraph"E" taskList(taskItem(${x})))))`,
  ],
];
/** Ce que chaque commande du panneau pose, après le paragraphe du curseur. */
const INSERTED: [id: string, shape: string][] = [
  ['toggle', 'details(detailsSummary detailsContent(paragraph))'],
  ['callout', 'callout(paragraph)'],
  ['quote', 'blockquote(paragraph)'],
  ['bulletList', 'bulletList(listItem(paragraph))'],
  ['orderedList', 'orderedList(listItem(paragraph))'],
  ['taskList', 'taskList(taskItem(paragraph))'],
  ['heading1', 'heading'],
  ['code', 'codeBlock'],
  ['linkPreview', 'linkPreview'],
  ['image', 'image'],
  ['embed', 'embed paragraph'],
  ['divider', 'horizontalRule paragraph'],
  ['columns2', 'columns(column(paragraph) column(paragraph))'],
  ['mermaid', 'mermaid paragraph'],
];

describe('panneau « Insérer » : dans le conteneur du curseur, à plusieurs niveaux', () => {
  const pairs = CONTAINERS.flatMap(([name, wrap, shape]) =>
    INSERTED.map(([id, inserted]) => [id, name, wrap, shape, inserted] as const),
  );
  it.each(pairs)('« %s » dans %s', (id, name, wrap, shape, inserted) => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(p('Avant'), wrap(p('ICI')), p('Après')),
    });
    editors.push(editor);
    cursorIn(editor, 'ICI');
    insertById(editor, id);
    // Une liste du même type que celle du curseur : un élément de plus, pas une sous-liste.
    const sibling =
      (id === 'bulletList' && name === 'une puce') ||
      (id === 'orderedList' && name === 'un numéro') ||
      (id === 'taskList' && name.startsWith('une tâche'));
    const item = name.startsWith('une tâche') ? 'taskItem' : 'listItem';
    const expected = sibling
      ? shape(`paragraph"ICI") ${item}(paragraph`)
      : shape(`paragraph"ICI" ${inserted}`);
    expect(tops(editor)).toEqual(['paragraph"Avant"', expected, 'paragraph"Après"']);
    expect(editor.state.doc.check()).toBeUndefined();
  });

  it('tableau de la taille choisie, dans un encadré', () => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(callout(p('ICI')), p('Après')),
    });
    editors.push(editor);
    cursorIn(editor, 'ICI');
    insertTableSized(editor, 1, 2);
    expect(tops(editor)).toEqual([
      'callout(paragraph"ICI" table(tableRow(tableHeader(paragraph) tableHeader(paragraph))))',
      'paragraph"Après"',
    ]);
  });

  it('depuis le titre d’un bloc dépliant fermé : au début de son contenu, qui s’ouvre', () => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc({ ...details(p('Contenu')), attrs: { open: false } }, p('Après')),
    });
    editors.push(editor);
    cursorIn(editor, 'Titre');
    insertById(editor, 'callout');
    expect(tops(editor)).toEqual([
      'details(detailsSummary"Titre" detailsContent(callout(paragraph) paragraph"Contenu"))',
      'paragraph"Après"',
    ]);
    expect(editor.state.doc.child(0).attrs.open).toBe(true);
    // Le curseur est dans l'encadré, prêt à écrire.
    expect(editor.state.selection.$from.node(-1).type.name).toBe('callout');
  });

  it('carte sélectionnée dans un encadré : le bloc suit la carte, dans l’encadré', () => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(
        callout(p('E'), { type: 'linkPreview', attrs: { url: DEV, status: 'ready' } }),
        p('Après'),
      ),
    });
    editors.push(editor);
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'linkPreview') at = pos;
    });
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    insertById(editor, 'toggle');
    expect(tops(editor)).toEqual([
      'callout(paragraph"E" linkPreview details(detailsSummary detailsContent(paragraph)))',
      'paragraph"Après"',
    ]);
  });
});

describe('menu « / » dans un conteneur', () => {
  const slash = (editor: Editor, id: string) => {
    const at = editor.state.selection.from;
    editor.view.dispatch(editor.state.tr.insertText('/'));
    runSlash(
      editor,
      slashItems().find((item) => item.key === id)!,
      { from: at, to: at + 1 },
    );
  };
  const open = (content: JSONContent) => {
    const editor = new Editor({ extensions: documentExtensions('D'), content });
    editors.push(editor);
    return editor;
  };

  it('depuis le titre d’un bloc dépliant : le bloc entre dans son contenu, le titre reste', () => {
    const editor = open(doc(details(p('Contenu')), p('Après')));
    cursorIn(editor, 'Titre');
    slash(editor, 'callout');
    expect(tops(editor)).toEqual([
      'details(detailsSummary"Titre" detailsContent(callout(paragraph) paragraph"Contenu"))',
      'paragraph"Après"',
    ]);
  });

  it.each(['callout', 'quote'] as const)(
    '« %s » sur la ligne d’une tâche : posé dans la tâche (avant : rien ne se passait)',
    (id) => {
      const editor = open(doc(tasks(task(p('')), task(p('Suite'))), p('Après')));
      editor.commands.setTextSelection(3);
      slash(editor, id);
      const inner = id === 'callout' ? 'callout(paragraph)' : 'blockquote(paragraph)';
      expect(tops(editor)).toEqual([
        `taskList(taskItem(paragraph ${inner}) taskItem(paragraph"Suite"))`,
        'paragraph"Après"',
      ]);
    },
  );

  /** Commande tapée en entier au curseur (« /callout »), puis choisie : la plage du menu la couvre. */
  const typed = (editor: Editor, id: string, text: string) => {
    const at = editor.state.selection.from;
    editor.view.dispatch(editor.state.tr.insertText(text));
    runSlash(
      editor,
      slashItems().find((item) => item.key === id)!,
      { from: at, to: at + text.length },
    );
  };
  /** Nombre d'étapes d'Annuler qu'il faut pour revenir au document `before`. */
  const undoSteps = (editor: Editor, before: string) => {
    let steps = 0;
    while (JSON.stringify(tops(editor)) !== before && steps < 5 && editor.commands.undo()) steps++;
    return JSON.stringify(tops(editor)) === before ? steps : -1;
  };

  it.each([
    ['callout', '/callout', 'callout(paragraph)'],
    ['quote', '/quote', 'blockquote(paragraph)'],
  ] as const)(
    '« %s » tapé au milieu de la ligne d’une tâche : seul « %s » est retiré, le texte qui suit reste',
    (id, text, inner) => {
      const editor = open(doc(tasks(task(p('Acheter du pain'))), p('Après')));
      cursorIn(editor, 'Acheter du pain', 'Acheter'.length);
      typed(editor, id, text);
      expect(tops(editor)).toEqual([
        `taskList(taskItem(paragraph"Acheter du pain" ${inner}))`,
        'paragraph"Après"',
      ]);
    },
  );

  it('« /callout » sur la tête vide d’une tâche qui a une sous-tâche : la sous-liste et son texte restent', () => {
    const editor = open(doc(tasks(task(p(''), tasks(task(p('Sous-tâche longue'))))), p('Après')));
    editor.commands.setTextSelection(3);
    typed(editor, 'callout', '/callout');
    expect(tops(editor)).toEqual([
      'taskList(taskItem(paragraph callout(paragraph) taskList(taskItem(paragraph"Sous-tâche longue"))))',
      'paragraph"Après"',
    ]);
    // Le curseur est dans l'encadré posé.
    expect(editor.state.selection.$from.node(-1).type.name).toBe('callout');
  });

  it.each(['callout', 'quote'] as const)(
    '« %s » sur la ligne d’une tâche : une seule étape d’Annuler, qui rend aussi la commande tapée',
    (id) => {
      const editor = open(doc(tasks(task(p('Acheter du pain'))), p('Après')));
      cursorIn(editor, 'Acheter du pain');
      const text = `/${id}`;
      editor.view.dispatch(editor.state.tr.insertText(text).setMeta('addToHistory', false));
      const before = JSON.stringify(tops(editor));
      const at = editor.state.selection.from - text.length;
      runSlash(
        editor,
        slashItems().find((item) => item.key === id)!,
        { from: at, to: at + text.length },
      );
      expect(tops(editor)[0]).toContain('taskItem(paragraph"Acheter du pain" ');
      expect(undoSteps(editor, before)).toBe(1);
    },
  );

  it('« Texte » sur une ligne vide d’un encadré : la ligne y reste (avant : elle en sortait)', () => {
    const editor = open(doc(callout(p('E'), p('')), p('Après')));
    cursorIn(editor, '');
    slash(editor, 'text');
    expect(tops(editor)).toEqual(['callout(paragraph"E" paragraph)', 'paragraph"Après"']);
  });

  it('« Liste de tâches » dans le second paragraphe d’une tâche : une tâche de plus (avant : la tâche sortait de sa liste)', () => {
    const editor = open(doc(tasks(task(p('T'), p(''))), p('Après')));
    cursorIn(editor, '');
    slash(editor, 'taskList');
    expect(tops(editor)).toEqual([
      'taskList(taskItem(paragraph"T") taskItem(paragraph))',
      'paragraph"Après"',
    ]);
  });

  it.each([
    ['bulletList', 'une ligne de la page', doc(p('Ligne'), p('Après')), 'Ligne'],
    [
      'bulletList',
      'le second paragraphe d’une tâche (sous-liste)',
      doc(tasks(task(p('T'), p('Suite'))), p('Après')),
      'Suite',
    ],
    [
      'taskList',
      'une ligne vide sous une tâche (tâche suivante)',
      doc(tasks(task(p('T'), p(''))), p('Après')),
      '',
    ],
  ] as const)(
    '« %s » tapé dans %s : une seule étape d’Annuler, qui rend aussi la commande tapée',
    (id, _name, content, line) => {
      const editor = open(content);
      cursorIn(editor, line);
      const text = `/${id}`;
      editor.view.dispatch(editor.state.tr.insertText(text).setMeta('addToHistory', false));
      const before = JSON.stringify(tops(editor));
      const at = editor.state.selection.from - text.length;
      runSlash(
        editor,
        slashItems().find((item) => item.key === id)!,
        { from: at, to: at + text.length },
      );
      expect(JSON.stringify(tops(editor))).not.toBe(before);
      expect(JSON.stringify(tops(editor))).not.toContain(text);
      expect(undoSteps(editor, before)).toBe(1);
    },
  );
});

describe('poignée › Transformer, sur un bloc imbriqué', () => {
  const open = (...content: JSONContent[]) => {
    const editor = new Editor({ extensions: documentExtensions('D'), content: doc(...content) });
    editors.push(editor);
    return editor;
  };
  const posOf = (editor: Editor, type: string) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === type) at = pos;
    });
    return at;
  };
  const bullets = (...texts: string[]): JSONContent => ({
    type: 'bulletList',
    content: texts.map((text) => ({ type: 'listItem', content: [p(text)] })),
  });

  it('« Encadré » sur une liste placée dans un encadré : la liste entière est entourée', () => {
    // Avant : un encadré vide se posait dans le premier élément de la liste.
    const editor = open(callout(p('E'), bullets('A', 'B')), p('Après'));
    expect(wrapBlockAt(editor, posOf(editor, 'bulletList'), 'callout')).toBe(true);
    expect(tops(editor)).toEqual([
      'callout(paragraph"E" callout(bulletList(listItem(paragraph"A") listItem(paragraph"B"))))',
      'paragraph"Après"',
    ]);
    // Le curseur est resté dans la liste, et un seul Annuler la sort de l'encadré.
    expect(editor.state.selection.$from.parent.textContent).toBe('A');
    editor.commands.undo();
    expect(tops(editor)[0]).toBe(
      'callout(paragraph"E" bulletList(listItem(paragraph"A") listItem(paragraph"B")))',
    );
  });

  it('« Encadré » sur une sous-liste, sur une citation imbriquée : entourées là où elles sont', () => {
    const sub = open(tasks(task(p('T'), bullets('A'))), p('Après'));
    wrapBlockAt(sub, posOf(sub, 'bulletList'), 'callout');
    expect(tops(sub)[0]).toBe(
      'taskList(taskItem(paragraph"T" callout(bulletList(listItem(paragraph"A")))))',
    );
    const quoted = open(details({ type: 'blockquote', content: [p('Q')] }), p('Après'));
    wrapBlockAt(quoted, posOf(quoted, 'blockquote'), 'callout');
    expect(tops(quoted)[0]).toBe(
      'details(detailsSummary"Titre" detailsContent(callout(blockquote(paragraph"Q"))))',
    );
  });

  it('« Encadré », « Citation » sur une ligne de texte d’un conteneur : la ligne est entourée, comme avant', () => {
    const boxed = open(callout(p('E'), p('X')), p('Après'));
    cursorIn(boxed, 'E');
    let at = -1;
    boxed.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === 'X') at = pos;
    });
    wrapBlockAt(boxed, at, 'callout');
    expect(tops(boxed)[0]).toBe('callout(paragraph"E" callout(paragraph"X"))');
    const quoted = open(callout(p('E'), p('X')), p('Après'));
    wrapBlockAt(quoted, at, 'blockquote');
    expect(tops(quoted)[0]).toBe('callout(paragraph"E" blockquote(paragraph"X"))');
  });
});

// --- Clavier ----------------------------------------------------------------------------------

/**
 * Touche pressée dans l'éditeur, par un vrai évènement : `commands.keyboardShortcut` ne rejoue que
 * les étapes de la transaction et perd la sélection qu'elle pose. Rend vrai si la touche est prise.
 */
function press(editor: Editor, key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('coller une adresse sur une ligne vide d’un conteneur', () => {
  /** Collage tel que le navigateur l'envoie (voir `selectionBar.test.tsx`). */
  function paste(editor: Editor, text: string) {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        getData: (type: string) => (type === 'text/plain' ? text : ''),
        files: [],
        items: [],
      },
    });
    editor.view.dom.dispatchEvent(event);
  }
  const pasted = (...content: JSONContent[]) => {
    const editor = new Editor({ extensions: documentExtensions('D'), content: doc(...content) });
    editors.push(editor);
    cursorIn(editor, '');
    paste(editor, DEV);
    return tops(editor)[0];
  };

  it('encadré, bloc dépliant, citation, colonne : la carte prend la place de la ligne', () => {
    expect(pasted(callout(p('A'), p('')), p('Fin'))).toBe(
      'callout(paragraph"A" linkPreview paragraph)',
    );
    expect(pasted(details(p('A'), p('')), p('Fin'))).toBe(
      'details(detailsSummary"Titre" detailsContent(paragraph"A" linkPreview paragraph))',
    );
    expect(pasted({ type: 'blockquote', content: [p('A'), p('')] }, p('Fin'))).toBe(
      'blockquote(paragraph"A" linkPreview paragraph)',
    );
    expect(
      pasted(
        {
          type: 'columns',
          content: [
            { type: 'column', content: [p('A'), p('')] },
            { type: 'column', content: [p('B')] },
          ],
        },
        p('Fin'),
      ),
    ).toBe('columns(column(paragraph"A" linkPreview paragraph) column(paragraph"B"))');
  });

  it('à plusieurs niveaux, et sous la première ligne d’une tâche', () => {
    expect(pasted(callout(p('E'), details(p('A'), p(''))), p('Fin'))).toBe(
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A" linkPreview paragraph)))',
    );
    expect(pasted(tasks(task(p('A'), p(''))), p('Fin'))).toBe(
      'taskList(taskItem(paragraph"A" linkPreview paragraph))',
    );
  });

  it('première ligne d’un élément de liste : un lien dans le texte, comme avant', () => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(tasks(task(p('A')), task(p(''))), p('Fin')),
    });
    editors.push(editor);
    cursorIn(editor, '');
    paste(editor, DEV);
    expect(tops(editor)[0]).toBe(`taskList(taskItem(paragraph"A") taskItem(paragraph"${DEV}"))`);
  });
});

describe('clavier : entrer dans un conteneur et en sortir', () => {
  const open = (...content: JSONContent[]) => {
    const editor = new Editor({ extensions: documentExtensions('D'), content: doc(...content) });
    editors.push(editor);
    return editor;
  };
  const quote = (...content: JSONContent[]): JSONContent => ({ type: 'blockquote', content });
  const bullets = (...items: JSONContent[][]): JSONContent => ({
    type: 'bulletList',
    content: items.map((content) => ({ type: 'listItem', content })),
  });
  const place = (editor: Editor) => {
    const { $from } = editor.state.selection;
    return `${$from.parent.textContent}@${$from.parentOffset}`;
  };

  it.each([
    [
      'un bloc dépliant',
      details(p('A')),
      'details(detailsSummary"Titre" detailsContent(paragraph"A" paragraph"TXT"))',
    ],
    ['un encadré', callout(p('A')), 'callout(paragraph"A" paragraph"TXT")'],
    ['une citation', quote(p('A')), 'blockquote(paragraph"A" paragraph"TXT")'],
    [
      'une liste',
      bullets([p('A')], [p('B')]),
      'bulletList(listItem(paragraph"A") listItem(paragraph"B" paragraph"TXT"))',
    ],
  ])('Tab après %s : le bloc y entre, le curseur à sa place', (_, container, shape) => {
    const editor = open(container, p('TXT'), p('Fin'));
    cursorIn(editor, 'TXT', 2);
    expect(press(editor, 'Tab')).toBe(true);
    expect(tops(editor)).toEqual([shape, 'paragraph"Fin"']);
    expect(place(editor)).toBe('TXT@2');
    expect(editor.state.doc.check()).toBeUndefined();
  });

  it('Tab après un bloc dépliant fermé : il s’ouvre', () => {
    const editor = open({ ...details(p('A')), attrs: { open: false } }, p('TXT'));
    cursorIn(editor, 'TXT');
    press(editor, 'Tab');
    expect(editor.state.doc.child(0).attrs.open).toBe(true);
    expect(tops(editor)[0]).toBe(
      'details(detailsSummary"Titre" detailsContent(paragraph"A" paragraph"TXT"))',
    );
  });

  it('Tab deux fois : dans l’encadré, puis dans le bloc dépliant qui le précède dans l’encadré', () => {
    const editor = open(callout(p('E'), details(p('A'))), p('TXT'), p('Fin'));
    cursorIn(editor, 'TXT');
    press(editor, 'Tab');
    press(editor, 'Tab');
    expect(tops(editor)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A" paragraph"TXT")))',
      'paragraph"Fin"',
    ]);
    // Et retour, un niveau à la fois.
    press(editor, 'Tab', true);
    expect(tops(editor)[0]).toBe(
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A")) paragraph"TXT")',
    );
    press(editor, 'Tab', true);
    expect(tops(editor)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A")))',
      'paragraph"TXT"',
      'paragraph"Fin"',
    ]);
  });

  it.each([
    ['un encadré', callout(p('A'), p('TXT'), p('B')), 'callout(paragraph"A" paragraph"B")'],
    [
      'un bloc dépliant',
      details(p('A'), p('TXT'), p('B')),
      'details(detailsSummary"Titre" detailsContent(paragraph"A" paragraph"B"))',
    ],
    ['une citation', quote(p('A'), p('TXT'), p('B')), 'blockquote(paragraph"A" paragraph"B")'],
  ])(
    'Maj + Tab dans %s : le bloc en sort, juste après, sans le couper en deux',
    (_, container, shape) => {
      const editor = open(container, p('Fin'));
      cursorIn(editor, 'TXT', 1);
      expect(press(editor, 'Tab', true)).toBe(true);
      expect(tops(editor)).toEqual([shape, 'paragraph"TXT"', 'paragraph"Fin"']);
      expect(place(editor)).toBe('TXT@1');
    },
  );

  it('Maj + Tab sur le seul bloc d’un bloc dépliant : le titre et le bloc dépliant restent', () => {
    const editor = open(details(p('TXT')), p('Fin'));
    cursorIn(editor, 'TXT');
    press(editor, 'Tab', true);
    expect(tops(editor)).toEqual([
      'details(detailsSummary"Titre" detailsContent(paragraph))',
      'paragraph"TXT"',
      'paragraph"Fin"',
    ]);
  });

  it.each([
    ['une carte', { type: 'linkPreview', attrs: { url: DEV, status: 'ready' } }, 'linkPreview'],
    ['une image', { type: 'image', attrs: { src: 'data:image/png;base64,AAAA' } }, 'image'],
  ] as const)(
    '%s sélectionnée après un encadré : Tab et Maj + Tab restent au navigateur (ses boutons, la suite de la page)',
    (_, block, name) => {
      const editor = open(callout(p('A'), block), block, p('Fin'));
      const before = tops(editor);
      const found: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === name) found.push(pos);
      });
      const select = (at: number) =>
        editor.view.dispatch(
          editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)),
        );
      // Après l'encadré : Tab ne la fait pas entrer dedans.
      select(found[1]);
      press(editor, 'Tab');
      expect(tops(editor)).toEqual(before);
      // Dans l'encadré : Maj + Tab ne l'en sort pas.
      select(found[0]);
      press(editor, 'Tab', true);
      expect(tops(editor)).toEqual(before);
    },
  );

  it('du texte sélectionné : Tab n’est pas pris (il passe au contrôle suivant)', () => {
    const editor = open(bullets([p('Un')]), p('Un mot ici'), quote(p('Deux mots')), p('Fin'));
    const before = tops(editor);
    const at = cursorIn(editor, 'Un mot ici');
    editor.commands.setTextSelection({ from: at - 3, to: at });
    expect(press(editor, 'Tab')).toBe(false);
    const inQuote = cursorIn(editor, 'Deux mots');
    editor.commands.setTextSelection({ from: inQuote - 4, to: inQuote });
    expect(press(editor, 'Tab', true)).toBe(false);
    expect(tops(editor)).toEqual(before);
  });

  it.each([
    ['/', '/titre'],
    ['@', '@a'],
    ['[[', '[[a'],
    [':', ':sou'],
  ])(
    'menu « %s » ouvert sur la ligne qui suit une liste : Tab est au menu, le bloc ne bouge pas',
    (_, typed) => {
      const editor = open(bullets([p('Premier')]), p(''), p('Fin'));
      cursorIn(editor, '');
      editor.view.dispatch(editor.state.tr.insertText(typed));
      // Le menu est bien ouvert : un greffon de suggestion est actif.
      const active = editor.state.plugins.some((plugin) => {
        const state: unknown = plugin.getState(editor.state);
        return (
          !!state && typeof state === 'object' && (state as { active?: unknown }).active === true
        );
      });
      expect(active).toBe(true);
      press(editor, 'Tab');
      // Le paragraphe n'est pas entré dans la liste (le menu, lui, fait ce qu'il veut de sa ligne).
      expect(tops(editor)[0]).toBe('bulletList(listItem(paragraph"Premier"))');
      expect(editor.state.doc.childCount).toBe(3);
    },
  );

  it('les listes, les tableaux et le code gardent leurs touches', () => {
    // Élément de liste : Tab le descend d'un niveau, comme avant.
    const list = open(bullets([p('A')], [p('B')]), p('Fin'));
    cursorIn(list, 'B');
    press(list, 'Tab');
    expect(tops(list)[0]).toBe(
      'bulletList(listItem(paragraph"A" bulletList(listItem(paragraph"B"))))',
    );
    press(list, 'Tab', true);
    expect(tops(list)[0]).toBe('bulletList(listItem(paragraph"A") listItem(paragraph"B"))');
    // Cellule : Tab passe à la cellule suivante, le bloc ne bouge pas.
    const cell = (...content: JSONContent[]): JSONContent => ({ type: 'tableCell', content });
    const table = open(
      {
        type: 'table',
        content: [{ type: 'tableRow', content: [cell(callout(p('A')), p('TXT')), cell(p('Z'))] }],
      },
      p('Fin'),
    );
    cursorIn(table, 'TXT');
    press(table, 'Tab');
    expect(tops(table)[0]).toBe(
      'table(tableRow(tableCell(callout(paragraph"A") paragraph"TXT") tableCell(paragraph"Z")))',
    );
    expect(place(table).startsWith('Z')).toBe(true);
    // Code après un encadré : pas déplacé, Tab y reste un retrait.
    const code = open(callout(p('A')), {
      type: 'codeBlock',
      content: [{ type: 'text', text: 'x' }],
    });
    cursorIn(code, 'x');
    press(code, 'Tab');
    expect(tops(code)[0]).toBe('callout(paragraph"A")');
    expect(tops(code)[1].startsWith('codeBlock')).toBe(true);
  });

  it('Entrée sur une ligne vide en fin de conteneur imbriqué : on en sort d’un niveau', () => {
    const editor = open(callout(p('E'), details(p('A'), p(''))), p('Fin'));
    cursorIn(editor, '');
    press(editor, 'Enter');
    expect(tops(editor)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A")) paragraph)',
      'paragraph"Fin"',
    ]);
    press(editor, 'Enter');
    expect(tops(editor)).toEqual([
      'callout(paragraph"E" details(detailsSummary"Titre" detailsContent(paragraph"A")))',
      'paragraph',
      'paragraph"Fin"',
    ]);
  });
});
