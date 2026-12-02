// Fond coloré d'un bloc (Format › Fond, menu Couleur du bloc), seul ou avec une décoration Focus ou
// Bloc, d'après la feuille de style de l'éditeur (cascade refaite : `src/test/cssCascade.ts`).
//
// Deux défauts relevés le 2 décembre 2026 : dans un document, `.prose [data-bg]` donnait le gris à
// tous les fonds (plus spécifique que `[data-bg='green']`) ; et le fond de la décoration Bloc
// passait devant celui choisi.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cascade as cascadeOf, parseRules } from '@/test/cssCascade';

const RULES = parseRules(readFileSync(path.resolve(__dirname, 'editor.css'), 'utf8'));
const cascade = (el: Element, prop: string) => cascadeOf(RULES, el, prop);

/** Paragraphes d'un document, avec leurs attributs. */
function render(...blocks: Record<string, string>[]) {
  document.body.innerHTML = `<div class="ProseMirror prose">${blocks
    .map(
      (attrs) =>
        `<p ${Object.entries(attrs)
          .map(([k, v]) => `${k}="${v}"`)
          .join(' ')}>texte</p>`,
    )
    .join('')}</div>`;
  return [...document.querySelectorAll('p')];
}
const tone = (el: Element) => cascade(el, '--tone');
const background = (el: Element) => cascade(el, 'background');

describe('fond coloré d’un bloc', () => {
  it('prend la teinte choisie, pas le gris', () => {
    const [green, blue, gray] = render(
      { 'data-bg': 'green' },
      { 'data-bg': 'blue' },
      { 'data-bg': 'gray' },
    );
    expect(tone(green)).toBe('var(--hue-green)');
    expect(tone(blue)).toBe('var(--hue-blue)');
    expect(tone(gray)).toBe('var(--hue-gray)');
    expect(background(green)).toContain('var(--tone)');
  });

  it('avec la décoration Bloc : le fond arrondi prend la teinte', () => {
    const [chosen, plain] = render(
      { 'data-decoration': 'block', 'data-bg': 'green' },
      { 'data-decoration': 'block' },
    );
    expect(tone(chosen)).toBe('var(--hue-green)');
    expect(background(chosen)).toContain('var(--tone)');
    expect(cascade(chosen, 'border-radius')).toBe('var(--radius)');
    // Sans fond choisi (« ∅ ») : le fond de la décoration, comme avant.
    expect(background(plain)).toContain('var(--text) 6%');
  });

  it('avec la décoration Focus : la barre et le fond prennent la teinte', () => {
    const [chosen, plain] = render(
      { 'data-decoration': 'focus', 'data-bg': 'red' },
      { 'data-decoration': 'focus' },
    );
    expect(tone(chosen)).toBe('var(--hue-red)');
    expect(background(chosen)).toContain('var(--tone)');
    expect(cascade(chosen, 'border-inline-start-color')).toBe('var(--tone)');
    expect(cascade(plain, 'border-inline-start-color')).toBe('');
    expect(cascade(plain, 'border-inline-start')).toContain('var(--accent)');
    expect(background(plain)).toBe('');
  });

  it('des blocs voisins décorés pareil restent un seul ensemble', () => {
    const [first, second] = render(
      { 'data-decoration': 'block', 'data-bg': 'blue' },
      { 'data-decoration': 'block', 'data-bg': 'blue' },
    );
    expect(cascade(first, 'margin-bottom')).toBe('0');
    expect(cascade(second, 'margin-top')).toBe('0');
    expect(cascade(first, 'border-bottom-left-radius')).toBe('0');
    expect(cascade(second, 'border-top-left-radius')).toBe('0');
    expect(background(first)).toContain('var(--tone)');
    expect(background(second)).toContain('var(--tone)');
  });

  it('deux Focus voisins, l’un sans fond puis l’un avec : pas de couture', () => {
    const [plain, tinted] = render(
      { 'data-decoration': 'focus' },
      { 'data-decoration': 'focus', 'data-bg': 'green' },
    );
    expect(cascade(plain, 'margin-bottom')).toBe('0');
    expect(cascade(tinted, 'margin-top')).toBe('0');
    // Même écart qu'entre deux blocs d'un même ensemble (6 px), pas la marge d'un bloc seul (8 px).
    expect(cascade(tinted, 'padding-top')).toBe('6px');
  });
});
