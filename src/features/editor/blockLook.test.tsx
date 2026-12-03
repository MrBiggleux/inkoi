// Décoration (Focus, Bloc) et fond d'un bloc qui a sa propre vue (`blockLook.ts`).
//
// Défaut relevé le 3 décembre 2026 : sur un bloc de code, un encadré ou une image, Format › Décoration
// enregistrait l'attribut sans que rien ne change à l'écran (Format › Fond de même sur du code) ; et un
// bloc dépliant gardait la décoration qu'il avait à son ouverture.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Editor, Extension, type JSONContent } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { cascade, parseRules } from '@/test/cssCascade';
import { setBlockBackground, setDecoration } from './blockFormat';
import { documentExtensions } from './extensions';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne calcule aucune géométrie : ProseMirror en demande pour montrer la sélection.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;

const RULES = parseRules(readFileSync(path.resolve(__dirname, 'editor.css'), 'utf8'));

const text = (value: string) => [{ type: 'text', text: value }];
const paragraph = (attrs?: JSONContent['attrs']): JSONContent => ({
  type: 'paragraph',
  attrs,
  content: text('texte'),
});
type Make = (attrs?: JSONContent['attrs']) => JSONContent;
const BLOCKS: Record<string, Make> = {
  codeBlock: (attrs) => ({ type: 'codeBlock', attrs, content: text('a') }),
  'codeBlock (commande)': (attrs) => ({
    type: 'codeBlock',
    attrs: { ...attrs, command: true },
    content: text('ls'),
  }),
  callout: (attrs) => ({ type: 'callout', attrs, content: [paragraph()] }),
  image: (attrs) => ({
    type: 'image',
    attrs: { ...attrs, src: 'data:image/png;base64,iVBORw0KGgo=' },
  }),
  linkPreview: (attrs) => ({
    type: 'linkPreview',
    attrs: { ...attrs, url: 'https://exemple.org', title: 'Exemple', status: 'ready' },
  }),
  details: (attrs) => ({
    type: 'details',
    attrs,
    content: [
      { type: 'detailsSummary', content: text('Titre') },
      { type: 'detailsContent', content: [paragraph()] },
    ],
  }),
};

const table: Make = (attrs) => ({
  type: 'table',
  attrs,
  content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph()] }] }],
});

let editor: Editor;
let unmount = () => {};
afterEach(() => {
  unmount();
  document.body.innerHTML = '';
});

/** Fond écrit en variable de style, comme une couleur libre. */
const StyledBackground = Extension.create({
  name: 'styledBackground',
  addGlobalAttributes: () => [
    {
      types: ['callout'],
      attributes: {
        background: {
          default: null,
          renderHTML: (a) => (a.background ? { style: `--tone: ${a.background}` } : {}),
        },
      },
    },
  ],
});

async function mount(...content: JSONContent[]) {
  const host = document.createElement('div');
  document.body.append(host);
  editor = new Editor({
    extensions: [...documentExtensions('page'), StyledBackground],
    content: { type: 'doc', content },
    editorProps: { attributes: { class: 'prose' } },
  });
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    editor.destroy();
  };
  await act(async () => root.render(<EditorContent editor={editor} />));
}
const block = (index = 0) => editor.view.dom.children[index] as HTMLElement;
const decoration = (index?: number) => block(index).getAttribute('data-decoration');
const background = () => block().getAttribute('data-bg');
const change = (run: () => unknown) => act(async () => void run());

describe.each(Object.entries(BLOCKS))('%s', (_name, make) => {
  it('montre la décoration enregistrée', async () => {
    await mount(make({ decoration: 'focus' }));
    expect(decoration()).toBe('focus');
  });

  it('suit la décoration choisie, changée, annulée puis retirée, sans recréer le bloc', async () => {
    await mount(make());
    const dom = block();
    expect(decoration()).toBeNull();
    await change(() => editor.commands.setNodeSelection(0));
    await change(() => setDecoration(editor, 'focus'));
    expect(decoration()).toBe('focus');
    await change(() => editor.commands.setNodeSelection(0));
    await change(() => setDecoration(editor, 'block'));
    expect(decoration()).toBe('block');
    await change(() => editor.commands.undo());
    expect(decoration()).toBeNull();
    await change(() => editor.commands.redo());
    expect(decoration()).toBe('block');
    await change(() => editor.commands.setNodeSelection(0));
    await change(() => setDecoration(editor, null));
    expect(decoration()).toBeNull();
    expect(block()).toBe(dom);
  });
});

it('bloc de code : montre son fond, le change et le retire', async () => {
  await mount(BLOCKS.codeBlock({ background: 'green' }));
  expect(background()).toBe('green');
  await change(() => editor.commands.setTextSelection(1));
  await change(() => setBlockBackground(editor, 'blue'));
  expect(background()).toBe('blue');
  await change(() => setBlockBackground(editor, null));
  expect(background()).toBeNull();
});

// La vue d'un tableau est recréée quand un de ses attributs change : seul le résultat compte.
it('tableau : décoration sur son enveloppe, choisie, changée, annulée puis retirée', async () => {
  const shown = () => {
    expect(block().className).toContain('tableWrapper');
    // Une seule décoration : le `<table>` n'en porte pas une seconde, dans le cadre de la première.
    expect(block().querySelector('[data-decoration]')).toBeNull();
    return decoration();
  };
  await mount(table({ decoration: 'focus' }));
  expect(shown()).toBe('focus');
  await change(() => editor.commands.setNodeSelection(0));
  await change(() => setDecoration(editor, 'block'));
  expect(shown()).toBe('block');
  await change(() => editor.commands.undo());
  expect(shown()).toBe('focus');
  await change(() => editor.commands.setNodeSelection(0));
  await change(() => setDecoration(editor, null));
  expect(shown()).toBeNull();
});

it('un fond écrit en style laisse les autres variables de l’enveloppe', async () => {
  await mount(BLOCKS.callout({ background: 'blue' }));
  const { style } = block();
  style.setProperty('--task-chars', '3');
  expect(style.getPropertyValue('--tone')).toBe('blue');
  await change(() => editor.commands.setNodeSelection(0));
  await change(() => setBlockBackground(editor, 'purple'));
  expect(style.getPropertyValue('--tone')).toBe('purple');
  await change(() => editor.commands.setNodeSelection(0));
  await change(() => setBlockBackground(editor, null));
  expect(style.getPropertyValue('--tone')).toBe('');
  expect(style.getPropertyValue('--task-chars')).toBe('3');
});

it.each(['focus', 'block'])('%s : des blocs voisins forment un seul ensemble', async (look) => {
  const attrs = { decoration: look };
  await mount(
    paragraph(attrs),
    BLOCKS.codeBlock(attrs),
    BLOCKS.callout(attrs),
    BLOCKS.image(attrs),
    table(attrs),
    paragraph(attrs),
  );
  for (const index of [1, 2, 3]) {
    // Rien entre deux blocs, ni autour du contenu dans le cadre.
    expect(cascade(RULES, block(index), 'margin-top')).toBe('0');
    expect(cascade(RULES, block(index), 'margin-bottom')).toBe('0');
    expect(cascade(RULES, block(index).firstElementChild!, 'margin-block')).toBe('0');
  }
  // Le tableau n'a de marge que sur son enveloppe : l'ensemble la retire aussi.
  expect(cascade(RULES, block(4), 'margin-top')).toBe('0');
  expect(cascade(RULES, block(4), 'margin-bottom')).toBe('0');
});
