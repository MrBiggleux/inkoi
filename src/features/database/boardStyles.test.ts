// Garde-fous de la mise en page du kanban, que jsdom ne mesure pas.
//
// « Nouvelle carte » garde sa hauteur au bas d'une colonne. Une colonne est une pile flexible de
// hauteur bornée (`max-height`) : en-tête, cartes (qui défilent), puis « Nouvelle carte ». Quand les
// cartes débordent, la pile rétrécit ses éléments, et le bouton, rétrécissable par défaut, tombait de
// 32 à 19 px (mesuré dans Chromium et WebKit, 50 cartes dans une colonne). Au doigt, il n'avait pas
// non plus les 44 px d'une zone de toucher.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(__dirname, 'database.css'), 'utf8');
/** Déclarations d'une règle dont le sélecteur est exactement `selector`. */
const rule = (selector: string, source = css) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(source);
  return match?.[1] ?? '';
};
/** Contenu de tous les blocs `@media <condition>`, mis bout à bout. */
const media = (condition: string) => {
  let all = '';
  for (let start = css.indexOf(`@media ${condition} {`); start >= 0;) {
    const open = css.indexOf('{', start);
    let depth = 0;
    let i = open;
    for (; i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) break;
    }
    all += css.slice(open + 1, i);
    start = css.indexOf(`@media ${condition} {`, i);
  }
  return all;
};

describe('« Nouvelle carte » du kanban', () => {
  it('ne rétrécit pas quand les cartes de la colonne débordent', () => {
    expect(rule('.add-card')).toMatch(/flex:\s*none/);
    expect(rule('.add-card')).toMatch(/height:\s*32px/);
  });

  it('a la hauteur d’une zone de toucher au doigt', () => {
    expect(rule('.add-card', media('(pointer: coarse)'))).toMatch(/height:\s*44px/);
  });
});

// Les sections d'un kanban groupé ne dessinent que ce qui tient dans leur boîte (`content-visibility`,
// dont dépend la fluidité d'une grande base). En blocs ordinaires, elles avaient la largeur visible
// du tableau, plus étroite que leurs colonnes : défilé vers la droite, les cartes étaient coupées.
describe('sections du kanban groupé', () => {
  it('sont aussi larges que toutes les colonnes', () => {
    expect(rule('.board.grouped')).toMatch(/display:\s*grid/);
    expect(rule('.board.grouped')).toMatch(/grid-template-columns:\s*minmax\(max-content,\s*1fr\)/);
    // La grille étire ses sections : la règle du kanban non groupé (`flex-start`) ne vaut pas ici.
    expect(rule('.board.grouped')).toMatch(/align-items:\s*stretch/);
  });

  it('hors de l’écran, ne sont ni dessinées ni mises en page', () => {
    expect(rule('.board-section')).toMatch(/content-visibility:\s*auto/);
  });
});
