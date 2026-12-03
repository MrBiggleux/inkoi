// Une liste décorée (Focus, Bloc) ou à fond choisi garde le retrait où se placent ses puces et ses
// numéros (cascade refaite : `src/test/cssCascade.ts`).
//
// Défaut relevé le 3 décembre 2026 : la marge de la décoration remplaçait ce retrait, et les « 1. » et
// « 2. » d'une liste se dessinaient par-dessus la barre du Focus, ou hors du fond du Bloc.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cascade, parseRules } from '@/test/cssCascade';

const RULES = parseRules(readFileSync(path.resolve(__dirname, 'editor.css'), 'utf8'));
/** Marge intérieure du côté des marqueurs, quel que soit le nom de propriété employé. */
const start = (el: Element) =>
  cascade(RULES, el, ['padding', 'padding-left', 'padding-inline', 'padding-inline-start']);

function render(html: string) {
  document.body.innerHTML = `<div class="ProseMirror prose">${html}</div>`;
  return document.querySelector('.prose > *')!;
}
const LOOKS = ['data-decoration="focus"', 'data-decoration="block"'].flatMap((look) => [
  look,
  `${look} data-bg="green"`,
  // Couleur libre ou dégradé (`paint.ts`) : même cadre.
  `${look} data-free data-bg="rainbow"`,
]);

describe.each(LOOKS)('liste avec %s', (look) => {
  it('puces et numéros : la marge de la décoration, plus le retrait des marqueurs', () => {
    expect(start(render(`<ul ${look}><li>a</li></ul>`))).toBe('calc(14px + 1.4em)');
    expect(start(render(`<ol ${look}><li>a</li></ol>`))).toBe('calc(14px + 1.4em)');
  });

  it('tâches et journal à puces : la marge d’un paragraphe décoré', () => {
    expect(start(render(`<p ${look}>a</p>`))).toBe('14px');
    expect(start(render(`<ul data-type="taskList" ${look}><li>a</li></ul>`))).toBe('14px');
    expect(start(render(`<ul data-type="bullet-log" ${look}><li>a</li></ul>`))).toBe('14px');
  });

  it('liste imbriquée : son retrait ordinaire', () => {
    render(`<ul ${look}><li>a<ol><li>b</li></ol></li></ul>`);
    expect(start(document.querySelector('ol')!)).toBe('1.4em');
  });
});

it('le retrait des marqueurs est celui d’une liste sans décoration', () => {
  expect(start(render('<ul><li>a</li></ul>'))).toBe('1.4em');
});

it.each(['data-bg="green"', 'data-free data-bg="#ff00aa"', 'data-free data-bg="rainbow"'])(
  'fond choisi sans décoration (%s) : la marge du fond, plus le retrait des marqueurs',
  (bg) => {
    expect(start(render(`<ul ${bg}><li>a</li></ul>`))).toBe('calc(8px + 1.4em)');
    expect(start(render(`<ol ${bg}><li>a</li></ol>`))).toBe('calc(8px + 1.4em)');
    expect(start(render(`<ul data-type="taskList" ${bg}><li>a</li></ul>`))).toBe('8px');
  },
);
