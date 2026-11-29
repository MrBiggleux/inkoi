// Accent propre à une page (#89) : ses jetons dérivés suivent tous l'accent de la page. L'accent
// fort avait été oublié : les commandes actives d'une page gardaient celui du thème, sauf en
// « Toujours sombre », où la palette posée sur la page le recomposait (ADR 0019 §4).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import themes from '../../styles/themes.css?raw';

// `?raw` ne lit que themes.css dans les tests (vite.config.ts) : lecture directe.
const shell = readFileSync(path.resolve(__dirname, '../../styles/shell.css'), 'utf8');

/** Règle de shell.css qui pose l'accent d'une page dans une famille. */
const accentRule = (family: 'light' | 'dark') =>
  new RegExp(`\\{\\s*--accent: var\\(--look-accent-${family}\\);([^}]*)\\}`).exec(shell)?.[1] ?? '';
/** Accent fort d'une famille de palettes, tel que themes.css le compose. */
const familyStrong = (block: RegExp) =>
  /--accent-strong: ([^;]+);/.exec(block.exec(themes)?.[1] ?? '')?.[1] ?? '';

describe('accent propre à une page', () => {
  it.each([
    ['light', /\n:root,\n\[data-kind='light'\] \{([^}]*)\}/],
    ['dark', /\n\[data-kind='dark'\] \{([^}]*)\}/],
  ] as const)(
    'famille %s : l’accent fort est recomposé, aux proportions de la famille',
    (family, block) => {
      const expected = familyStrong(block).replace('var(--accent)', `var(--look-accent-${family})`);
      expect(expected).toContain(`var(--look-accent-${family})`);
      expect(accentRule(family)).toContain(`--accent-strong: ${expected};`);
    },
  );
});
