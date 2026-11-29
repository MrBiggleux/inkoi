// Coche d'une pastille choisie (onglet Style) : lisible sur toute pastille, claire, sombre ou en
// dégradé, parce qu'elle est posée sur un disque aux couleurs du panneau et non à même la pastille.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const here = (file: string) => readFileSync(path.join(__dirname, file), 'utf8');
const css = here('appearance.css');
const panel = here('AppearancePanel.tsx');

/** Déclarations d'une règle, d'après son sélecteur exact. */
const rule = (selector: string) =>
  new RegExp(`\\n${selector.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('coche d’une pastille choisie', () => {
  it('sur un disque au fond et au texte du panneau, dont le contraste est tenu par les palettes', () => {
    const mark = rule('.look-swatch-mark');
    // `--text` sur `--bg-elev` : 4,5:1 sur chaque palette (themes.test.ts) et sur chaque teinte
    // de coque (contentColors.test.ts), quelle que soit la couleur de la pastille autour.
    expect(mark).toContain('background: var(--bg-elev);');
    expect(mark).toContain('color: var(--text);');
  });

  it('la coche est rendue dans ce disque, jamais à même la pastille', () => {
    expect(panel).toMatch(/className="look-swatch-mark"[^>]*>\s*<Check /);
    expect(panel.match(/<Check /g)).toHaveLength(1);
  });
});
