// Pages ajoutées à un carnet sans page à taille propre, avant et après le lot 4 de l'ADR 0022.
//
// Le lot 4 est le premier qui écrit `size`. Un carnet créé d'un PDF en A4 portrait, ou sans PDF,
// ne doit rien y gagner : ni champ, ni ordre de champs, donc ni schéma 3 ni journal au format 3
// (ADR 0022 §1, « Qui reçoit une taille », et décision 4). Chaque contenu est comparé au
// caractère près à un relevé pris sur `main` avant toute ligne du lot
// (`test-fixtures/notebookWrites.before.json`, commit dans le fichier), jamais régénéré.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hasOwnSize } from './pageSize';
import { playScenarios, SCENARIOS } from './test-fixtures/notebookWrites';

const FILE = path.resolve(__dirname, 'test-fixtures/notebookWrites.before.json');

/** Identifiants comptés : `crypto.randomUUID` rend `page-1`, `page-2`… le temps d'un scénario. */
function counted(play: () => string): string {
  let n = 0;
  const spy = vi
    .spyOn(crypto, 'randomUUID')
    .mockImplementation(() => `page-${++n}` as ReturnType<typeof crypto.randomUUID>);
  try {
    return play();
  } finally {
    spy.mockRestore();
  }
}

describe('un carnet sans page à taille propre s’écrit comme avant le lot 4', () => {
  const before = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string>;

  it('le relevé couvre chaque scénario, pris sur main', () => {
    expect(before.commit).toBe('9011f20');
    expect(Object.keys(before).filter((k) => k !== 'commit')).toEqual(Object.keys(SCENARIOS));
  });

  for (const name of Object.keys(SCENARIOS))
    it(`${name} : même contenu, au caractère près`, () => {
      expect(playScenarios(counted)[name]).toBe(before[name]);
    });

  it('aucune de ces pages ne porte de taille : le carnet reste au schéma 2', () => {
    for (const json of Object.values(playScenarios(counted))) {
      // « "size":3 » est l'épaisseur d'un tracé ; la taille d'une page est un objet.
      expect(json).not.toMatch(/"size":\s*[{[n"]/);
      const { notebook } = JSON.parse(json) as { notebook: { pages: { size?: unknown }[] } };
      expect(notebook.pages.some(hasOwnSize)).toBe(false);
    }
  });
});
