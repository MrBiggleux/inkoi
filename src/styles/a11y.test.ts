// Garde-fous d'accessibilité du CSS (#68) : tailles de texte en `rem` (elles suivent la taille
// de l'interface) et animations coupées par le thème comme par le système.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
// `?raw` ne lit que themes.css dans les tests (vite.config.ts) : lecture directe.
const base = readFileSync(path.join(SRC, 'styles/base.css'), 'utf8');
const cssFiles = () =>
  (readdirSync(SRC, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.css'))
    .map((f) => f.split(path.sep).join('/'));

describe('accessibilité du CSS (#68)', () => {
  it('aucune taille de texte en px : tout suit la taille de l’interface', () => {
    const fautifs = cssFiles().flatMap((f) =>
      readFileSync(path.join(SRC, f), 'utf8')
        .split('\n')
        .map((ligne, i) => ({ ligne, i }))
        .filter(({ ligne }) => /font(-size)?:[^;]*\b\d+(\.\d+)?px/.test(ligne))
        // Exceptions : la racine elle-même, et une taille de contenu enregistrée (texte d'une
        // forme de diagramme, `var(--dg-font-size, 14px)`), qui ne suit pas l'interface.
        .filter(({ ligne }) => !/calc\(16px \* var\(--ui-scale|var\(--[\w-]+, \d/.test(ligne))
        .map(({ ligne, i }) => `${f}:${i + 1} ${ligne.trim()}`),
    );
    expect(fautifs).toEqual([]);
  });

  it('la racine suit --ui-scale', () => {
    expect(base).toMatch(/html \{\s*font-size: calc\(16px \* var\(--ui-scale, 1\)\);/);
  });

  it('animations et transitions coupées par le thème et par le système', () => {
    const off = /\[data-motion='off'\] \*,[\s\S]*?\{([^}]*)\}/.exec(base)?.[1] ?? '';
    const system = /prefers-reduced-motion: reduce\) \{[\s\S]*?\{([^}]*)\}/.exec(base)?.[1] ?? '';
    for (const rules of [off, system]) {
      expect(rules).toContain('animation: none !important');
      expect(rules).toContain('transition: none !important');
      expect(rules).toContain('scroll-behavior: auto !important');
    }
  });
});
