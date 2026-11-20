import { readdirSync, statSync } from 'node:fs';
import { join, parse } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** Tous les dossiers de `src`, récursivement. */
function folders(dir: string): string[] {
  return [
    dir,
    ...readdirSync(dir)
      .map((name) => join(dir, name))
      .filter((path) => statSync(path).isDirectory())
      .flatMap(folders),
  ];
}

describe('noms de fichiers', () => {
  // Windows et macOS ne distinguent pas la casse : `PageObjects.tsx` et `pageObjects.ts`, tous
  // deux importés sans extension (`./pageObjects`), cassent la compilation chez eux seulement. Un
  // CSS s'importe avec son extension : `Home.tsx` et `home.css` ne se confondent pas.
  it('aucun module ne diffère d’un autre du même dossier par la casse seule', () => {
    const clashes: string[] = [];
    for (const dir of folders(SRC)) {
      const seen = new Map<string, string>();
      for (const file of readdirSync(dir)) {
        if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
        const key = parse(file).name.toLowerCase();
        const other = seen.get(key);
        if (other && other !== parse(file).name) clashes.push(`${dir}: ${other} / ${file}`);
        else seen.set(key, parse(file).name);
      }
    }
    expect(clashes).toEqual([]);
  });
});
