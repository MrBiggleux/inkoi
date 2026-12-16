import { strToU8, zlibSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IMAGE_WIDTH,
  isPng,
  MAX_PIXELS,
  pixelCost,
  pngSize,
  prepareImage,
  sourceHash,
} from './prepare';

/* PNG fabriqués ici, blocs et sommes de contrôle compris : `stripImageMetadata` lit la structure. */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const be = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: Uint8Array) => {
  const body = new Uint8Array([...strToU8(type), ...data]);
  return [...be(data.length), ...body, ...be(crc32(body))];
};
/** PNG en niveaux de gris, uni, avec un bloc de texte (une métadonnée). */
function png(width: number, height: number) {
  const raw = new Uint8Array((width + 1) * height);
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk('IHDR', new Uint8Array([...be(width), ...be(height), 8, 0, 0, 0, 0])),
    ...chunk('tEXt', strToU8('Author\0Quelqu’un')),
    ...chunk('IDAT', zlibSync(raw)),
    ...chunk('IEND', new Uint8Array(0)),
  ]);
}

/** Décodeur simulé (jsdom n'en a pas) : dimensions lues dans l'en-tête, PNG redessiné de `drawn` octets. */
function decoder(drawn: number) {
  const sizes: { width: number; height: number }[] = [];
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const bytes = await new Promise<Uint8Array>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(blob);
    });
    const size = pngSize(bytes);
    if (!size) throw new Error('décodage');
    return { ...size, close: () => undefined };
  });
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return {
      drawImage: () => sizes.push({ width: this.width, height: this.height }),
    };
  } as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toBlob = function (done: BlobCallback) {
    done(new Blob([new Uint8Array(drawn)], { type: 'image/png' }));
  };
  return sizes;
}

afterEach(() => vi.unstubAllGlobals());

describe('préparation d’une image de décoration', () => {
  it('lit les dimensions d’un PNG sans le décoder', () => {
    const image = png(700, 450);
    expect(isPng(image)).toBe(true);
    expect(pngSize(image)).toEqual({ width: 700, height: 450 });
    expect(pixelCost(image)).toBe(315_000);
    expect(pngSize(strToU8('pas un png, mais assez long pour un en-tête'))).toBeNull();
    // Taille inconnue avant décodage (JPEG, WebP) : un coût prudent.
    expect(pixelCost(strToU8('jpeg'))).toBeGreaterThan(4_000_000);
  });

  it('donne la même empreinte au même fichier, une autre à un autre', async () => {
    const a = await sourceHash(png(10, 10));
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(await sourceHash(png(10, 10))).toBe(a);
    expect(await sourceHash(png(10, 11))).not.toBe(a);
  });

  it('réduit à 800 px une image plus large, quel que soit son poids', async () => {
    const sizes = decoder(5_000_000);
    const prepared = await prepareImage(png(2000, 1000), 'grande.png');
    expect(sizes).toEqual([{ width: IMAGE_WIDTH, height: 400 }]);
    // L'image écrite est la réduite, même plus lourde que le fichier d'origine.
    expect(prepared).toMatchObject({ kind: 'png' });
    expect(prepared.data.size).toBe(5_000_000);
  });

  it('garde un petit PNG tel quel, sans ses métadonnées, quand le redessiner l’alourdirait', async () => {
    decoder(50_000);
    const original = png(700, 700);
    const prepared = await prepareImage(original, 'palette.png');
    expect(prepared.data.size).toBeLessThan(original.length);
    const kept = new Uint8Array(
      await new Promise<ArrayBuffer>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(prepared.data);
      }),
    );
    expect(pngSize(kept)).toEqual({ width: 700, height: 700 });
    expect(new TextDecoder('latin1').decode(kept)).not.toContain('Author');
  });

  it('redessine un petit PNG quand sa copie est plus légère', async () => {
    decoder(40);
    const prepared = await prepareImage(png(700, 700), 'lourde.png');
    expect(prepared.data.size).toBe(40);
  });

  it('assainit un SVG, refuse ce qui n’en est pas un', async () => {
    const prepared = await prepareImage(
      strToU8(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>x</script><circle r="2"/></svg>',
      ),
      'Dessin.SVG',
    );
    expect(prepared.kind).toBe('svg');
    expect(prepared.data.type).toBe('image/svg+xml');
    await expect(prepareImage(strToU8('<html></html>'), 'faux.svg')).rejects.toBeTruthy();
  });

  it('refuse une image aux dimensions démesurées, avant de la décoder', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const side = Math.ceil(Math.sqrt(MAX_PIXELS)) + 1;
    // Seul l'en-tête compte : pas besoin des pixels.
    const header = png(1, 1);
    header.set(be(side), 16);
    header.set(be(side), 20);
    await expect(prepareImage(header, 'bombe.png')).rejects.toBeTruthy();
    expect(decode).not.toHaveBeenCalled();
  });

  it('refuse une image illisible', async () => {
    decoder(10);
    await expect(prepareImage(strToU8('du bruit'), 'bruit.png')).rejects.toBeTruthy();
  });
});
