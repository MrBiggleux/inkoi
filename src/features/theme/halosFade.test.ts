// Fondu des halos (ADR 0019 §3) : quand la teinte de la coque change, les halos changent avec son
// fond, et non d'un coup sous un fond encore en fondu. Ce test tient le montage CSS qui le permet ;
// les contrastes sous le halo restent ceux de halos.test.ts.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import themes from '../../styles/themes.css?raw';

// `?raw` ne lit que themes.css dans les tests (vite.config.ts) : lecture directe.
const SRC = path.resolve(__dirname, '../..');
const shell = readFileSync(path.join(SRC, 'styles/shell.css'), 'utf8');
const appShell = readFileSync(path.join(SRC, 'app/AppShell.tsx'), 'utf8');

/** Corps de la déclaration `@property` d'une variable. */
const property = (name: string) =>
  new RegExp(`@property --${name} \\{([^}]*)\\}`).exec(themes)?.[1] ?? '';

describe('fondu des halos', () => {
  it('leurs deux couleurs sont des couleurs pour le navigateur, qui sait alors les interpoler', () => {
    for (const name of ['halo-1', 'halo-2']) {
      expect(property(name), name).toContain("syntax: '<color>'");
      expect(property(name), name).toContain('initial-value: transparent');
    }
  });

  it('rien n’est hérité : pendant le fondu, la page n’est pas recalculée avec la coque', () => {
    for (const name of ['halo-1', 'halo-2', 'halos'])
      expect(property(name), name).toContain('inherits: false');
  });

  it('la coque recompose toujours ses halos, teintée ou non (fondu dans les deux sens)', () => {
    const composers = /\n([^{}]*)\{\s*--halo-color:/.exec(themes)?.[1] ?? '';
    expect(composers).toContain('[data-shell]');
    expect(appShell).toMatch(/className="app"\s+data-shell=""/);
  });

  it('et les perd comme les autres : contraste élevé, couleurs forcées, réglage « Halos »', () => {
    const off = /\n([^{}]*)\{\s*--halos: none;\s*\}/.exec(themes)?.[1] ?? '';
    expect(off).toContain(
      ":is([data-halos='off'], [data-palette^='contraste'], [data-forced='on']) [data-shell]",
    );
  });

  it('la coque les fait changer avec son fond, à la vitesse du thème', () => {
    const transitions = [...shell.matchAll(/\n\.app \{\s*transition:([^;]*);/g)].map((m) => m[1]);
    const fade = transitions.find((t) => t.includes('--halo-1')) ?? '';
    for (const name of ['background-color', '--halo-1', '--halo-2'])
      expect(fade, name).toContain(`${name} var(--motion-duration) var(--ease)`);
  });
});
