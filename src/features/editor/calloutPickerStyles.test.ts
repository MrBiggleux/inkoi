// Menu de l'icône d'un encadré : aucune barre de défilement horizontale. Sous WebKit, la marge
// native des boutons de la grille d'icônes (35 px pour une piste de 33) élargissait la grille de
// 4 px, et le menu défilait en largeur (constaté le 2 décembre 2026, Chromium épargné).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('menu de l’icône : pas de défilement en largeur', () => {
  const css = readFileSync(path.resolve(__dirname, 'blocks.css'), 'utf8');
  const rule = (selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
  };
  it('les grilles ne s’élargissent pas au contenu de leurs boutons (WebKit)', () => {
    for (const grid of ['.callout-emojis', '.callout-presets', '.callout-looks'])
      expect(rule(grid)).toMatch(/repeat\(\d, minmax\(0, 1fr\)\)/);
    expect(rule('.callout-emojis button')).toMatch(/padding:\s*0/);
    expect(rule('.callout-emojis button')).toMatch(/min-width:\s*0/);
  });
});
