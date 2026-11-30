// Image ajoutée à la main, prête à devenir une pièce jointe (ADR 0020 §2, lot M1.3) : ce qui est
// gardé tel quel, ce qui est réduit, et le nom sous lequel le fichier s'enregistre.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataUrlBlob, IMAGE_KEEP_LIMIT, imageRule, inlineImage, prepareImage } from './files';

/** Fichier d'un poids donné, sans vraie image dedans : le décodeur est simulé. */
const file = (name: string, type: string, size = 1024) =>
  new File([new Uint8Array(size)], name, { type });

const MIB = 1024 * 1024;

interface Drawn {
  width: number;
  height: number;
  type: string;
  quality: number | undefined;
}

let drawn: Drawn[];

/** Décodeur du navigateur : une image de `width` × `height`, ou rien (format illisible ici). */
function decoder(size: { width: number; height: number } | null) {
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => {
      if (!size) throw new Error('format');
      return { ...size, close: vi.fn() };
    }),
  );
}

beforeEach(() => {
  drawn = [];
  // jsdom n'a pas de canevas : on note ce qui lui est demandé.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    type,
    quality,
  ) {
    drawn.push({ width: this.width, height: this.height, type: type ?? '', quality });
    done(new Blob([new Uint8Array(2048)], { type }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('règle d’image partagée avec les importeurs du cœur', () => {
  interface Case {
    name: string;
    type: string;
    size: number;
    decodable: boolean;
    reduce: 'image/jpeg' | 'image/png' | null;
    extension: string | null;
  }
  const shared = JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/image_rule_cases.json'),
      'utf8',
    ),
  ) as { keepLimit: number; cases: Case[] };

  it('lit la suite de cas du cœur', () => {
    expect(shared.cases.length).toBeGreaterThanOrEqual(20);
    expect(shared.keepLimit).toBe(IMAGE_KEEP_LIMIT);
  });

  it.each(shared.cases)('$name', ({ type, size, decodable, reduce, extension }) => {
    expect(imageRule(type, size, decodable)).toEqual({ reduce, extension });
  });
});

describe('prepareImage', () => {
  it('garde le fichier d’origine jusqu’à 5 Mio, avec ses proportions', async () => {
    decoder({ width: 4000, height: 3000 });
    for (const [name, type] of [
      ['photo.jpg', 'image/jpeg'],
      ['capture.png', 'image/png'],
      ['dessin.webp', 'image/webp'],
    ]) {
      const original = file(name, type, 4 * MIB);
      const prepared = await prepareImage(original);
      expect(prepared.file).toBe(original);
      expect(prepared.ratio).toBe(0.75);
    }
    // Pile à la limite : encore gardé.
    const edge = file('limite.jpg', 'image/jpeg', IMAGE_KEEP_LIMIT);
    expect((await prepareImage(edge)).file).toBe(edge);
    expect(drawn).toEqual([]);
  });

  it('réduit au-delà de 5 Mio : 1 800 px de large, JPEG pour une photo, PNG sinon', async () => {
    decoder({ width: 6000, height: 4000 });
    const photo = await prepareImage(file('IMG_0042.JPG', 'image/jpeg', IMAGE_KEEP_LIMIT + 1));
    expect([photo.file.name, photo.file.type]).toEqual(['IMG_0042.jpg', 'image/jpeg']);
    expect(photo.file.size).toBe(2048);
    expect(photo.ratio).toBeCloseTo(4000 / 6000);
    const capture = await prepareImage(file('écran.png', 'image/png', 9 * MIB));
    expect([capture.file.name, capture.file.type]).toEqual(['écran.png', 'image/png']);
    expect(drawn).toEqual([
      { width: 1800, height: 1200, type: 'image/jpeg', quality: 0.85 },
      { width: 1800, height: 1200, type: 'image/png', quality: 0.85 },
    ]);
  });

  it('ne grossit pas une image lourde mais étroite', async () => {
    decoder({ width: 1200, height: 9000 });
    await prepareImage(file('frise.jpg', 'image/jpeg', 7 * MIB));
    expect(drawn).toEqual([{ width: 1200, height: 9000, type: 'image/jpeg', quality: 0.85 }]);
  });

  it('enregistre GIF et SVG tels quels, quel que soit leur poids', async () => {
    decoder({ width: 800, height: 600 });
    const gif = file('animation.gif', 'image/gif', 8 * MIB);
    expect((await prepareImage(gif)).file).toBe(gif);
    // Un SVG ne se décode pas toujours ici : gardé quand même, sans proportions.
    decoder(null);
    const svg = file('plan.svg', 'image/svg+xml', 6 * MIB);
    expect(await prepareImage(svg)).toMatchObject({ file: svg, ratio: null });
    expect(drawn).toEqual([]);
  });

  it('convertit un format que tous les appareils ne lisent pas, même léger', async () => {
    decoder({ width: 3000, height: 2000 });
    const prepared = await prepareImage(file('IMG_1.HEIC', 'image/heic', MIB));
    expect([prepared.file.name, prepared.file.type]).toEqual(['IMG_1.jpg', 'image/jpeg']);
    expect(drawn).toEqual([{ width: 1800, height: 1200, type: 'image/jpeg', quality: 0.85 }]);
  });

  it('garde telle quelle une image qui ne se décode pas ici', async () => {
    decoder(null);
    const unknown = file('scan.tiff', 'image/tiff', 6 * MIB);
    expect(await prepareImage(unknown)).toMatchObject({ file: unknown, ratio: null });
    // Sans décodeur du tout (vieux navigateur) : même chose.
    vi.stubGlobal('createImageBitmap', undefined);
    expect((await prepareImage(unknown)).file).toBe(unknown);
  });

  it('donne au fichier l’extension de son type : c’est elle que garde la pièce jointe', async () => {
    decoder({ width: 100, height: 50 });
    // Image collée : le presse-papiers l'appelle « image » ou « blob », sans extension.
    expect((await prepareImage(file('blob', 'image/png'))).file.name).toBe('blob.png');
    expect((await prepareImage(file('', 'image/jpeg'))).file.name).toBe('image.jpg');
    expect((await prepareImage(file('photo.jpeg', 'image/jpeg'))).file.name).toBe('photo.jpg');
    // Extension trompeuse : le type l'emporte.
    const renamed = await prepareImage(file('capture.txt', 'image/webp'));
    expect([renamed.file.name, renamed.file.type]).toEqual(['capture.webp', 'image/webp']);
    expect(renamed.file.size).toBe(1024);
  });

  it('rend le fichier d’origine si le canevas est refusé', async () => {
    decoder({ width: 40000, height: 30000 });
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => done(null));
    const huge = file('affiche.jpg', 'image/jpeg', 12 * MIB);
    expect((await prepareImage(huge)).file).toBe(huge);
  });
});

/*
 * Décision prise après le lot M1.3 : le fichier gardé n'a plus ses métadonnées. Vraies photos
 * d'essai, portant une position GPS (suite partagée avec le cœur, `imageMetadata.test.ts`).
 */
describe('prepareImage : métadonnées retirées du fichier gardé', () => {
  const fixtures = resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/image_metadata');
  const photo = (name: string, type: string) =>
    new File([new Uint8Array(readFileSync(resolve(fixtures, name)))], name, { type });
  const bytesOf = async (blob: Blob) =>
    Buffer.from(
      await new Promise<ArrayBuffer>((done) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(blob);
      }),
    );

  it.each([
    ['photo-gps.jpg', 'image/jpeg'],
    ['capture-gps.png', 'image/png'],
    ['photo-gps.webp', 'image/webp'],
  ])('%s : plus de position ni d’auteur, mêmes nom, type et proportions', async (name, type) => {
    decoder({ width: 48, height: 32 });
    const source = photo(name, type);
    expect((await bytesOf(source)).toString('latin1')).toMatch(/Fairphone|Camille/);
    const prepared = await prepareImage(source);
    const kept = await bytesOf(prepared.file);
    expect(kept.equals(readFileSync(resolve(fixtures, 'attendu', name)))).toBe(true);
    expect(kept.toString('latin1')).not.toMatch(/Fairphone|Camille|GPS|2026:07:14/);
    expect(prepared).toMatchObject({ file: { name, type }, ratio: 32 / 48 });
  });

  it('image qui ne se décode pas ici : nettoyée quand même si sa structure se lit', async () => {
    decoder(null);
    const prepared = await prepareImage(photo('photo-gps.jpg', 'image/jpeg'));
    expect((await bytesOf(prepared.file)).toString('latin1')).not.toContain('Fairphone');
    expect(prepared.ratio).toBeNull();
  });

  it('format qu’on ne sait pas nettoyer, fichier abîmé : gardé tel quel, jamais réécrit à moitié', async () => {
    decoder({ width: 48, height: 32 });
    const broken = photo('tronquee.jpg', 'image/jpeg');
    expect(await prepareImage(broken)).toMatchObject({ file: broken, metadataKept: true });
    const drawing = photo('dessin-editeur.svg', 'image/svg+xml');
    expect(await prepareImage(drawing)).toMatchObject({ file: drawing, metadataKept: true });
    // Nettoyée, ou sans rien à retirer : rien à signaler.
    expect((await prepareImage(photo('photo-gps.jpg', 'image/jpeg'))).metadataKept).toBe(false);
    expect((await prepareImage(photo('dessin.svg', 'image/svg+xml'))).metadataKept).toBe(false);
    expect((await prepareImage(photo('image.bmp', 'image/bmp'))).metadataKept).toBe(false);
  });

  it('entrée du journal : l’image gardée dans le contenu sans être redessinée perd aussi les siennes', async () => {
    decoder(null);
    const inline = await inlineImage(photo('photo-gps.jpg', 'image/jpeg'));
    expect(inline.src.startsWith('data:image/jpeg;base64,')).toBe(true);
    const kept = Buffer.from(inline.src.split(',')[1], 'base64');
    expect(kept.equals(readFileSync(resolve(fixtures, 'attendu', 'photo-gps.jpg')))).toBe(true);
  });
});

describe('dataUrlBlob', () => {
  it('décode une adresse `data:` en base64 ou en texte, sans passer par `fetch`', async () => {
    const png = dataUrlBlob('data:image/png;base64,iVBORw0KGgo=');
    expect([png.type, png.size]).toEqual(['image/png', 8]);
    const svg = dataUrlBlob('data:image/svg+xml,%3Csvg%20xmlns=%22a%22/%3E');
    expect(svg.type).toBe('image/svg+xml');
    expect(await svg.text()).toBe('<svg xmlns="a"/>');
  });

  it('lit ce qu’un navigateur affiche : « % » nu, base64 encodé en pourcents, espaces', async () => {
    // SVG écrit en clair, avec un « % » qui n'encode rien : `decodeURIComponent` le refusait.
    const svg = dataUrlBlob(
      "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='10'></svg>",
    );
    expect(svg.type).toBe('image/svg+xml');
    expect(await svg.text()).toBe(
      "<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='10'></svg>",
    );
    // Lettres accentuées en clair et en pourcents : les mêmes octets.
    expect(await dataUrlBlob('data:image/svg+xml,<text>é%C3%A9</text>').text()).toBe(
      '<text>éé</text>',
    );
    // Base64 dont le remplissage est encodé, coupé par des retours à la ligne, ou sans remplissage.
    for (const body of ['iVBORw0KGgo%3D', 'iVBO%0ARw0K\n Ggo=', 'iVBORw0KGgo']) {
      const png = dataUrlBlob(`data:image/png;base64,${body}`);
      expect([png.type, png.size]).toEqual(['image/png', 8]);
    }
    expect(dataUrlBlob('data:image/png;charset=x; base64 ,iVBORw0KGgo=').size).toBe(8);
  });

  it('refuse ce qui n’est pas une adresse `data:`, ou un base64 qui n’en est pas', () => {
    expect(() => dataUrlBlob('https://exemple.org/a.png')).toThrow();
    expect(() => dataUrlBlob('data:image/png;base64')).toThrow();
    expect(() => dataUrlBlob('data:image/png;base64,***')).toThrow();
  });
});
