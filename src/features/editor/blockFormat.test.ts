import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  changeIndent,
  formatState,
  setAlign,
  setDecoration,
  setFont,
  setTextStyle,
} from './blockFormat';
import { documentExtensions } from './extensions';
import { pageLinksAround, setPageDisplay } from './pageDisplay';

// Tous les éditeurs ouverts par un test sont détruits, pas seulement le dernier : deux tests en
// ouvrent deux (l'original et sa copie). Un éditeur oublié garde la minuterie de 20 ms de
// l'observateur de ProseMirror, qui lit `document` : déclenchée après la fin de l'environnement
// jsdom, elle faisait échouer la suite par intermittence (« document is not defined »).
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const open = (content: Record<string, unknown>) => {
  const editor = new Editor({ extensions: documentExtensions('page'), content });
  editors.push(editor);
  return editor;
};
type Json = { type?: string; attrs?: Record<string, unknown>; content?: Json[] };
const blocks = (e: Editor) => (e.getJSON() as Json).content ?? [];
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const link = (id: string) => ({ type: 'pageLink', attrs: { pageId: id, title: id } });

describe('format des blocs façon Craft (#317)', () => {
  it('styles de texte : titres et paragraphes Fort, Corps, Légende', () => {
    const e = open({ type: 'doc', content: [para('Un')] });
    e.commands.setTextSelection(2);
    setTextStyle(e, 'subtitle');
    expect(blocks(e)[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } });
    expect(formatState(e).textStyle).toBe('subtitle');
    setTextStyle(e, 'caption');
    expect(blocks(e)[0]).toMatchObject({ type: 'paragraph', attrs: { variant: 'caption' } });
    setTextStyle(e, 'body');
    expect(blocks(e)[0].attrs?.variant).toBeNull();
    expect(formatState(e).textStyle).toBe('body');
  });

  it('alignement, retrait borné et police', () => {
    const e = open({ type: 'doc', content: [para('Un')] });
    e.commands.setTextSelection(2);
    setAlign(e, 'center');
    for (let i = 0; i < 6; i++) changeIndent(e, 1);
    setFont(e, 'serif');
    expect(formatState(e)).toMatchObject({ align: 'center', indent: 4, font: 'serif' });
    changeIndent(e, -1);
    expect(formatState(e).indent).toBe(3);
    const html = e.getHTML();
    expect(html).toContain('data-align="center"');
    expect(html).toContain('data-indent="3"');
    expect(html).toContain('data-font="serif"');
  });

  it('décoration posée sur tous les blocs sélectionnés', () => {
    const e = open({ type: 'doc', content: [para('Un'), para('Deux'), para('Trois')] });
    e.commands.setTextSelection({ from: 2, to: e.state.doc.child(0).nodeSize + 3 });
    setDecoration(e, 'block');
    expect(blocks(e).map((b) => b.attrs?.decoration ?? null)).toEqual(['block', 'block', null]);
    // Relu depuis le HTML (copier-coller) : la décoration est gardée.
    const copy = open({ type: 'doc', content: [] });
    copy.commands.setContent(e.getHTML());
    expect(blocks(copy)[0].attrs?.decoration).toBe('block');
  });

  it('cartes : les blocs page voisins partagent affichage et colonnes', () => {
    const e = open({
      type: 'doc',
      content: [para('Avant'), link('a'), link('b'), link('c'), para('Après')],
    });
    e.commands.setNodeSelection(e.state.doc.child(0).nodeSize);
    expect(pageLinksAround(e)).toHaveLength(3);
    setPageDisplay(e, { display: 'card', columns: 3 });
    expect(
      blocks(e)
        .slice(1, 4)
        .map((b) => [b.attrs?.display, b.attrs?.columns]),
    ).toEqual([
      ['card', 3],
      ['card', 3],
      ['card', 3],
    ]);
    expect(e.getHTML()).toContain('data-display="card" data-card-columns="3"');
    // Recollée, la carte reste un bloc page (et n'est pas prise pour un bloc Colonnes).
    const copy = open({ type: 'doc', content: [] });
    copy.commands.setContent(e.getHTML());
    expect(blocks(copy)[1]).toMatchObject({
      type: 'pageLink',
      attrs: { pageId: 'a', display: 'card', columns: 3 },
    });
  });
});
