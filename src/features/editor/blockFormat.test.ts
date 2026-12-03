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

  describe('décoration dans un conteneur : le bloc du curseur, à toute profondeur', () => {
    const callout = (...content: Json[]) => ({ type: 'callout', content });
    const details = (...content: Json[]) => ({
      type: 'details',
      attrs: { open: true },
      content: [
        { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
        { type: 'detailsContent', content },
      ],
    });
    const columns = (...cols: Json[][]) => ({
      type: 'columns',
      content: cols.map((content) => ({ type: 'column', content })),
    });
    /** Curseur à la fin du bloc de texte `text` ; rend les nœuds décorés après « Bloc ». */
    const decorate = (e: Editor, text: string) => {
      let at = -1;
      e.state.doc.descendants((node, pos) => {
        if (at < 0 && node.isTextblock && node.textContent === text) at = pos + 1;
      });
      e.commands.setTextSelection(at);
      setDecoration(e, 'block');
      const found: string[] = [];
      e.state.doc.descendants((node) => {
        if (node.attrs.decoration)
          found.push(node.isTextblock ? `${node.type.name}:${node.textContent}` : node.type.name);
      });
      return found;
    };

    it('dans une colonne : le bloc de la colonne (avant : rien)', () => {
      const e = open({ type: 'doc', content: [columns([para('A')], [para('B')]), para('Fin')] });
      expect(decorate(e, 'B')).toEqual(['paragraph:B']);
      expect(formatState(e).decoration).toBe('block');
    });

    it('dans un encadré : la première ligne est l’encadré, les blocs suivants se décorent eux-mêmes', () => {
      const first = open({ type: 'doc', content: [callout(para('A'), para('B')), para('Fin')] });
      expect(decorate(first, 'A')).toEqual(['callout']);
      const second = open({ type: 'doc', content: [callout(para('A'), para('B')), para('Fin')] });
      expect(decorate(second, 'B')).toEqual(['paragraph:B']);
    });

    it('dans un bloc dépliant : le titre est le bloc dépliant, le contenu se décore bloc par bloc', () => {
      const title = open({ type: 'doc', content: [details(para('A')), para('Fin')] });
      expect(decorate(title, 'Titre')).toEqual(['details']);
      const inner = open({
        type: 'doc',
        content: [callout(para('E'), details(para('A'), para('B'))), para('Fin')],
      });
      expect(decorate(inner, 'B')).toEqual(['paragraph:B']);
    });

    it('élément de liste : sa liste, comme au premier niveau ; un bloc sous l’élément, lui-même', () => {
      const item = (...content: Json[]) => ({ type: 'listItem', content });
      const list = (...content: Json[]) => ({ type: 'bulletList', content });
      const e = open({
        type: 'doc',
        content: [callout(para('E'), list(item(para('A'), para('B')))), para('Fin')],
      });
      expect(decorate(e, 'A')).toEqual(['bulletList']);
      const below = open({
        type: 'doc',
        content: [list(item(para('A'), para('B'))), para('Fin')],
      });
      expect(decorate(below, 'B')).toEqual(['paragraph:B']);
    });

    it('le texte d’une cellule reste le tableau ; un encadré dans une cellule se décore', () => {
      const table = (...cells: Json[][]) => ({
        type: 'table',
        content: [
          { type: 'tableRow', content: cells.map((content) => ({ type: 'tableCell', content })) },
        ],
      });
      const text = open({ type: 'doc', content: [table([para('A')], [para('B')]), para('Fin')] });
      expect(decorate(text, 'B')).toEqual(['table']);
      const nested = open({
        type: 'doc',
        content: [table([para('A')], [para('B'), callout(para('C'))]), para('Fin')],
      });
      expect(decorate(nested, 'C')).toEqual(['callout']);
    });

    it('plusieurs blocs sélectionnés dans un encadré : eux, pas l’encadré', () => {
      const e = open({
        type: 'doc',
        content: [callout(para('A'), para('B'), para('C')), para('Fin')],
      });
      let from = -1;
      let to = -1;
      e.state.doc.descendants((node, pos) => {
        if (node.textContent === 'B' && node.isTextblock) from = pos + 1;
        if (node.textContent === 'C' && node.isTextblock) to = pos + 2;
      });
      e.commands.setTextSelection({ from, to });
      setDecoration(e, 'focus');
      const found: string[] = [];
      e.state.doc.descendants((node) => {
        if (node.attrs.decoration) found.push(`${node.type.name}:${node.textContent}`);
      });
      expect(found).toEqual(['paragraph:B', 'paragraph:C']);
    });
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
