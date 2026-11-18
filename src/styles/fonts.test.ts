import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FONT_STACKS } from '@/features/theme/tokens';

const css = readFileSync(path.join(__dirname, 'fonts.css'), 'utf8');
const third = readFileSync(path.join(__dirname, '../../THIRD_PARTY.md'), 'utf8');

describe('polices embarquées (#90)', () => {
  it('woff2 seulement, depuis les paquets, jamais depuis le réseau', () => {
    const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toMatch(/^@fontsource(-variable)?\/[a-z-]+\/files\/[a-z0-9-]+\.woff2$/);
      expect(url).toMatch(/-latin(-ext)?-/);
    }
  });

  it('chaque police embarquée est déclarée et notée dans THIRD_PARTY.md', () => {
    const families = new Set([...css.matchAll(/font-family: '([^']+)'/g)].map((m) => m[1]));
    for (const family of [
      'Caveat Variable',
      'Kalam',
      'Patrick Hand',
      'Literata Variable',
      'Fraunces Variable',
    ]) {
      expect(families).toContain(family);
      expect(
        Object.values(FONT_STACKS).some(
          (stack) => stack.startsWith(`"${family}"`) || stack.startsWith(`${family},`),
        ),
      ).toBe(true);
      expect(third).toContain(family.replace(' Variable', ''));
    }
    expect(third).toContain('SIL Open Font License 1.1');
  });
});
