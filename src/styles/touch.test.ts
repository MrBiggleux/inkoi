// Au doigt (`@media (pointer: coarse)`), les commandes du système ont une zone de toucher de 44 px
// (docs/UI.md §8). jsdom ne met rien en page : l'essai lit la règle qui l'emporte, les mesures se
// font dans un navigateur.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cascade, parseRules } from '@/test/cssCascade';

const read = (file: string) => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const COARSE = ['(pointer: coarse)'];
/** Sans les `@import` de tête, que le lecteur de règles prendrait pour le début de sélecteur. */
const BASE = read('styles/base.css').replace(/^@import.*$/gm, '');

/** Valeur gagnante de `property` pour l'élément décrit par `html`, au doigt ou à la souris. */
function value(css: string, html: string, selector: string, property: string, touch = true) {
  document.body.innerHTML = html;
  return cascade(parseRules(css, touch ? COARSE : []), document.querySelector(selector)!, property);
}

describe('commandes au doigt', () => {
  it('les jetons de hauteur passent à 44 px, au doigt seulement', () => {
    const root = (touch: boolean) =>
      parseRules(BASE, touch ? COARSE : [])
        .filter((r) => r.selectors.includes(':root'))
        .map((r) => [r.decls.get('--control-h'), r.decls.get('--control-h-sm')])
        .filter(([h]) => h)
        .at(-1);
    expect(root(true)).toEqual(['44px', '44px']);
    expect(root(false)).toEqual(['32px', '28px']);
  });

  it.each([
    ['petit bouton à icône', '<button class="icon-btn small"></button>', '.icon-btn', 'height'],
    ['petit bouton à icône', '<button class="icon-btn small"></button>', '.icon-btn', 'width'],
    ['pastille', '<button class="chip"></button>', '.chip', 'height'],
    ['ligne de menu', '<button class="menu-item"></button>', '.menu-item', 'min-height'],
    [
      'choix exclusif',
      '<div class="segmented"><button></button></div>',
      '.segmented button',
      'min-width',
    ],
  ])('%s : %s', (_name, html, selector, property) => {
    expect(value(BASE, html, selector, property)).toBe('44px');
    expect(value(BASE, html, selector, property, false)).not.toBe('44px');
  });

  // Les deux feuilles dans les deux ordres : celui de la compilation n'est pas garanti.
  it('l’étiquette d’une page l’emporte sur la hauteur de `.tag`', () => {
    const html = '<div class="page-tags"><span class="tag page-tag"></span></div>';
    const tags = read('features/tags/tags.css');
    expect(value(BASE + tags, html, '.page-tag', 'height')).toBe('44px');
    expect(value(tags + BASE, html, '.page-tag', 'height')).toBe('44px');
  });

  it.each([
    ['carnet', 'features/ink/notebook.css', 'ink-toolbar'],
    ['tableur', 'features/spreadsheet/sheet.css', 'sheet-toolbar'],
  ])('la barre du %s défile sur une ligne, et se replie à la souris', (_name, file, name) => {
    const html = `<div class="${name}"></div>`;
    expect(value(read(file), html, `.${name}`, 'flex-wrap')).toBe('nowrap');
    expect(value(read(file), html, `.${name}`, 'overflow-x')).toBe('auto');
    expect(value(read(file), html, `.${name}`, 'flex-wrap', false)).toBe('wrap');
  });

  it('« Annuler » reste en vue dans la barre du carnet', () => {
    const html = '<div class="ink-toolbar"><span class="ink-history"></span></div>';
    const css = read('features/ink/notebook.css');
    expect(value(css, html, '.ink-history', 'position')).toBe('sticky');
    expect(value(css, html, '.ink-history', 'display', false)).toBe('contents');
  });
});
