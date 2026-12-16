import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { asPersonal } from './personal';
import {
  buildPack,
  openPack,
  PACK_LIMITS,
  PACK_LIMITS_V1,
  PackError,
  readPack,
  readPackImages,
  type PackContent,
} from './packs';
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

  /** Manifeste tel qu'il est écrit dans l'archive. */
  const written = (bytes: Uint8Array) =>
    JSON.parse(strFromU8(unzipSync(bytes)['pack.json'])) as Record<string, unknown>;
  /** PNG d'essai, tous différents. */
  const png = (i: number) => new Uint8Array([...PNG, i & 255, i >> 8]);

  it('un pack sans thème se lit sans thème : celui de l’appareil restera en place (#663)', () => {
    const images = { ...sample(), theme: null, themes: [], looks: [] };
    const bytes = buildPack(images);
    expect(written(bytes)).not.toHaveProperty('theme');
    const read = readPack(bytes);
    expect(read.theme).toBeNull();
    expect(read.images).toHaveLength(2);
    // Écrit à la main, sans thème ou avec un thème qui n'en est pas un.
    for (const theme of [undefined, null, 'koi', 3]) {
      const pack = manifest({
        'pack.json': strToU8(JSON.stringify({ format: 'inkoi-pack', version: 1, theme })),
      });
      expect(readPack(pack).theme).toBeNull();
    }
  });

  it('reste en version 1 tant qu’une ancienne version d’Inkoi le lirait en entier', () => {
    expect(written(buildPack(sample())).version).toBe(1);
    const full = {
      ...sample(),
      images: Array.from({ length: PACK_LIMITS_V1.images }, (_, i) => ({
        name: `Image ${i}`,
        kind: 'png' as const,
        data: png(i),
      })),
    };
    expect(written(buildPack(full)).version).toBe(1);
  });

  it('passe en version 2 quand une ancienne version le lirait à moitié', () => {
    // Sans thème : elle remplacerait le thème en place par le thème par défaut.
    expect(written(buildPack({ ...sample(), theme: null })).version).toBe(2);
    // Plus de 200 images : elle couperait la liste en silence.
    const many = {
      ...sample(),
      images: Array.from({ length: PACK_LIMITS_V1.images + 50 }, (_, i) => ({
        name: `Image ${i}`,
        kind: 'png' as const,
        data: png(i),
      })),
    };
    const bytes = buildPack(many);
    expect(written(bytes).version).toBe(2);
    // Rien n'est coupé, ni à l'écriture ni à la lecture.
    expect(readPack(bytes).images).toHaveLength(250);
  });

  it('refuse d’écrire un pack hors bornes plutôt que de le couper', () => {
    const heavy = {
      ...sample(),
      images: [
        { name: 'Lourde', kind: 'png' as const, data: new Uint8Array(PACK_LIMITS.image + 1) },
      ],
    };
    expect(() => buildPack(heavy)).toThrow(PackError);
  });

  it('garde la collection, les étiquettes et l’empreinte de chaque image', () => {
    const content = sample();
    content.images[1] = {
      ...content.images[1],
      collection: 'Automne',
      tags: ['Feuilles', 'Orange'],
      hash: '0123456789abcdef',
    };
    const read = readPack(buildPack(content));
    expect(read.images[1]).toMatchObject({
      name: 'Point',
      collection: 'Automne',
      tags: ['Feuilles', 'Orange'],
      hash: '0123456789abcdef',
    });
    expect(read.images[0]).not.toHaveProperty('collection');
  });

  it('s’ouvre sans décompresser ses images, lues ensuite par lots', () => {
    const content = {
      ...sample(),
      images: Array.from({ length: 40 }, (_, i) => ({
        name: `Image ${i}`,
        kind: 'png' as const,
        data: png(i),
      })),
    };
    const bytes = buildPack(content);
    const pack = openPack(bytes);
    expect(pack.entries).toHaveLength(40);
    expect(pack.entries[3]).toEqual({ file: 'images/4.png', name: 'Image 3', kind: 'png' });
    const batch = readPackImages(bytes, pack.entries.slice(16, 32));
    expect(batch.map((image) => image.name)).toEqual(
      Array.from({ length: 16 }, (_, i) => `Image ${i + 16}`),
    );
    expect(batch[0].data).toEqual(png(16));
  });

  it('refuse un pack qui liste plus d’images que la bibliothèque n’en reçoit', () => {
    const images = Array.from({ length: PACK_LIMITS.images + 1 }, (_, i) => ({
      file: `images/${i + 1}.png`,
      name: '',
      kind: 'png',
    }));
    const pack = manifest({
      'pack.json': strToU8(JSON.stringify({ format: 'inkoi-pack', version: 2, images })),
    });
    expect(() => openPack(pack)).toThrow(PackError);
  });
});
