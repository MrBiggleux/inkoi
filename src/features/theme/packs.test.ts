import { strFromU8, strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { asPersonal } from './personal';
import { buildPack, PACK_LIMITS, PackError, readPack, type PackContent } from './packs';
import { PRESETS } from './tokens';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';

function sample(): PackContent {
  const theme = asPersonal(
    {
      ...PRESETS[2],
      typography: { ...PRESETS[2].typography, contentFont: 'caveat', baseSize: 18 },
    },
    'Carnet de voyage',
    [],
  );
  return {
    name: 'Voyage',
    theme,
    themes: [theme, asPersonal(PRESETS[1], 'Nuit', [])],
    looks: [
      { id: 'x', name: 'Kraft', look: { paper: 'lined', accent: 'terracotta', font: 'kalam' } },
    ],
    images: [
      { name: 'Cercle', kind: 'svg', data: strToU8(SVG) },
      { name: 'Point', kind: 'png', data: PNG },
    ],
  };
}

const manifest = (files: Record<string, Uint8Array>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(v)])));

describe('packs d’apparence (#92)', () => {
  it('un pack exporté puis importé redonne le même rendu', () => {
    const content = sample();
    const read = readPack(buildPack(content));
    expect(read.name).toBe('Voyage');
    expect(read.theme).toEqual(content.theme);
    expect(read.themes).toEqual(content.themes);
    expect(read.looks.map(({ name, look }) => ({ name, look }))).toEqual([
      { name: 'Kraft', look: content.looks[0].look },
    ]);
    expect(read.images.map((i) => [i.name, i.kind])).toEqual([
      ['Cercle', 'svg'],
      ['Point', 'png'],
    ]);
    expect(strFromU8(read.images[0].data)).toContain('<circle cx="5" cy="5" r="4"');
    expect(read.images[1].data).toEqual(PNG);
  });

  it('assainit les SVG et refuse les images déguisées', () => {
    const pack = manifest({
      'pack.json': strToU8(
        JSON.stringify({
          format: 'inkoi-pack',
          version: 1,
          theme: PRESETS[0],
          images: [
            { file: 'images/1.svg', name: 'piège', kind: 'svg' },
            { file: 'images/2.png', name: 'faux', kind: 'png' },
            { file: '../../etc/passwd', name: 'chemin', kind: 'png' },
          ],
        }),
      ),
      'images/1.svg': strToU8(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="1" height="1"/></svg>',
      ),
      'images/2.png': strToU8('<html>pas une image</html>'),
    });
    const read = readPack(pack);
    expect(read.images).toHaveLength(1);
    const svg = strFromU8(read.images[0].data);
    expect(svg).not.toMatch(/script|onload/);
    expect(svg).toContain('<rect');
  });

  it('refuse ce qui n’est pas un pack, une version plus récente ou une archive démesurée', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return e instanceof PackError ? e.code : 'autre';
      }
      return 'aucune';
    };
    expect(code(() => readPack(strToU8('pas une archive')))).toBe('notPack');
    expect(code(() => readPack(manifest({ 'autre.json': strToU8('{}') })))).toBe('notPack');
    expect(
      code(() =>
        readPack(manifest({ 'pack.json': strToU8('{"format":"inkoi-pack","version":99}') })),
      ),
    ).toBe('newerVersion');
    const huge = new Uint8Array(PACK_LIMITS.total + 1);
    expect(
      code(() =>
        readPack(
          manifest({
            'pack.json': strToU8('{"format":"inkoi-pack","version":1}'),
            'images/1.png': huge,
          }),
        ),
      ),
    ).toBe('tooLarge');
  });
});
