import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { caseOf, changeCase } from './textCase';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const open = (content: JSONContent) => {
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
const all = (s: string, mode: Parameters<typeof changeCase>[3]) =>
  changeCase(s, 0, s.length, mode, 'fr');

describe('changement de casse', () => {
  it('quatre casses, apostrophes et fins de phrase', () => {
    expect(all('l’eau de LA source. une autre !', 'sentence')).toBe(
      'L’eau de la source. Une autre !',
    );
    expect(all('l’EAU de la source', 'title')).toBe('L’eau De La Source');
    expect(all("Jean-pierre aujourd'hui", 'title')).toBe("Jean-Pierre Aujourd'hui");
    expect(all('Đorđe ČAVIĆ', 'lower')).toBe('đorđe čavić');
    expect(all('straße', 'upper')).toBe('STRASSE');
  });

  it('accents décomposés : ils ne coupent pas le mot', () => {
    const decomposed = 'e\u0301lan vital'.normalize('NFD');
    expect(all(decomposed, 'title')).toBe('E\u0301lan Vital'.normalize('NFD'));
    expect(all(decomposed, 'sentence')).toBe('E\u0301lan vital'.normalize('NFD'));
  });

  it('digrammes serbes en un caractère : forme de titre, pas majuscule', () => {
    expect(all('ǆep ǉubav ǌiva ǳ', 'title')).toBe('ǅep ǈubav ǋiva ǲ');
    expect(all('ǆep. ǉubav', 'sentence')).toBe('ǅep. ǈubav');
    expect(all('ǆep ǉubav', 'upper')).toBe('ǄEP ǇUBAV');
    expect(all('ǄEP', 'lower')).toBe('ǆep');
    expect(caseOf('ǅep ǈubav', 'sr')).toBe('title');
  });

  it('le début du mot et de la phrase se lisent avant la sélection', () => {
    // « mot » sélectionné à partir de « ot » : pas de capitale au milieu du mot.
    expect(changeCase('un mot', 4, 6, 'title', 'fr')).toBe('ot');
    expect(changeCase('Fin. début', 5, 10, 'sentence', 'fr')).toBe('Début');
    expect(changeCase('suite du texte', 6, 14, 'sentence', 'fr')).toBe('du texte');
  });

  it('casse actuelle (Maj + F3)', () => {
    expect(caseOf('abc déf', 'fr')).toBe('lower');
    expect(caseOf('ABC DÉF', 'fr')).toBe('upper');
    expect(caseOf('Abc Déf', 'fr')).toBe('title');
    expect(caseOf('aBc', 'fr')).toBe(null);
    expect(caseOf('123', 'fr')).toBe(null);
  });

  it('garde les marques et la sélection, même quand la longueur change', () => {
    const e = open(
      doc(
        text('la '),
        text('rue', [{ type: 'bold' }]),
        text(' straße', [{ type: 'link', attrs: { href: 'https://exemple.fr' } }]),
        text(' fin'),
      ),
    );
    e.commands.setTextSelection({ from: 1, to: 14 });
    e.commands.setTextCase('upper');
    const runs = (e.getJSON().content?.[0].content ?? []).map((n: JSONContent) => [
      n.text,
      (n.marks ?? []).map((m) => m.type as string),
    ]);
    expect(runs).toEqual([
      ['LA ', []],
      ['RUE', ['bold']],
      [' STRASSE', ['link']],
      [' fin', []],
    ]);
    const { from, to } = e.state.selection;
    expect(e.state.doc.textBetween(from, to)).toBe('LA RUE STRASSE');
  });

  it('réécrit de la fin vers le début : « ß » suivi d’un saut de ligne, d’un lien, d’un gras', () => {
    const e = open(
      doc(
        text('weiß'),
        { type: 'hardBreak' },
        text('ab'),
        text(' lien', [{ type: 'link', attrs: { href: 'https://exemple.fr' } }]),
        text(' fin', [{ type: 'bold' }]),
      ),
    );
    e.commands.selectAll();
    e.commands.setTextCase('upper');
    const nodes = (e.getJSON().content?.[0].content ?? []).map((n: JSONContent) => [
      n.text ?? n.type,
      (n.marks ?? []).map((m) => m.type as string),
    ]);
    expect(nodes).toEqual([
      ['WEISS', []],
      ['hardBreak', []],
      ['AB', []],
      [' LIEN', ['link']],
      [' FIN', ['bold']],
    ]);
  });

  it('Maj + F3 : minuscules, MAJUSCULES, Chaque Mot, minuscules', () => {
    const e = open(doc(text('Un Texte mêlé')));
    e.commands.selectAll();
    const press = () =>
      e.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', shiftKey: true }));
    const value = () => e.getText();
    press();
    expect(value()).toBe('un texte mêlé');
    press();
    expect(value()).toBe('UN TEXTE MÊLÉ');
    press();
    expect(value()).toBe('Un Texte Mêlé');
    press();
    expect(value()).toBe('un texte mêlé');
  });

  it('sans sélection, rien ne change', () => {
    const e = open(doc(text('abc')));
    e.commands.setTextSelection(2);
    expect(e.commands.setTextCase('upper')).toBe(false);
    expect(e.getText()).toBe('abc');
  });
});
