import { unzlibSync } from 'fflate';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import { describe, expect, it } from 'vitest';
import { docToPdfBlob, pdfBlob } from './pdf';
import { encodeRgbPng, isPdfSafeImage, readPngHeader } from './pdfImages';

/** Petite image RVBA opaque (dégradé), `width` × `height`. */
function pixels(width: number, height: number) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([i % 251, (i * 7) % 253, 90, 255], i * 4);
  return rgba;
}

const dataUrl = (bytes: Uint8Array) =>
  `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;

/** PNG dont l'en-tête est retouché (type de couleur, entrelacement) : seul l'en-tête est lu. */
function patched(colorType: number, interlace = 0) {
  const png = encodeRgbPng(pixels(4, 3), 4, 3);
  png[25] = colorType;
  png[28] = interlace;
  return png;
}

describe('images du PDF', () => {
  it("lit l'en-tête PNG et repère ce que pdfkit devrait décompresser", () => {
    expect(readPngHeader(patched(2))).toEqual({ width: 4, height: 3, needsDecode: false });
    expect(readPngHeader(patched(6))?.needsDecode).toBe(true);
    expect(readPngHeader(patched(4))?.needsDecode).toBe(true);
    expect(readPngHeader(patched(2, 1))?.needsDecode).toBe(true);
    expect(readPngHeader(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('repère une palette transparente (tRNS)', () => {
    const png = patched(3);
    // tRNS glissé avant IDAT (après IHDR : 8 + 25 octets).
    const trns = new Uint8Array([0, 0, 0, 1, 0x74, 0x52, 0x4e, 0x53, 0, 0, 0, 0, 0]);
    const withTrns = new Uint8Array([...png.subarray(0, 33), ...trns, ...png.subarray(33)]);
    expect(readPngHeader(png)?.needsDecode).toBe(false);
    expect(readPngHeader(withTrns)?.needsDecode).toBe(true);
  });

  it('JPEG et PNG opaque sont sûrs, PNG transparent, WebP et lien distant ne le sont pas', () => {
    expect(isPdfSafeImage(dataUrl(patched(2)))).toBe(true);
    expect(isPdfSafeImage(dataUrl(patched(6)))).toBe(false);
    expect(isPdfSafeImage('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
    expect(isPdfSafeImage('data:image/webp;base64,UklGR')).toBe(false);
    expect(isPdfSafeImage('https://example.com/a.png')).toBe(false);
  });

  it('écrit un PNG RVB fidèle (filtre Sub) que pdfkit intègre', async () => {
    const [width, height] = [37, 11];
    const rgba = pixels(width, height);
    const png = encodeRgbPng(rgba, width, height);
    // Données relues : chaque ligne commence par le filtre 1, pixels retrouvés à l'identique.
    const at = 33 + 8;
    const length = new DataView(png.buffer).getUint32(33);
    const raw = unzlibSync(png.subarray(at, at + length));
    for (let y = 0; y < height; y++) {
      expect(raw[y * (width * 3 + 1)]).toBe(1);
      const row = raw.subarray(y * (width * 3 + 1) + 1, (y + 1) * (width * 3 + 1));
      const out = new Uint8Array(row.length);
      for (let i = 0; i < row.length; i++) out[i] = (row[i] + (i >= 3 ? out[i - 3] : 0)) & 0xff;
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) expect(out[x * 3 + c]).toBe(rgba[(y * width + x) * 4 + c]);
    }
    const blob = await pdfBlob({
      content: [{ image: dataUrl(png), width: 100 }],
    } as TDocumentDefinitions);
    expect(blob.size).toBeGreaterThan(0);
  });

  it("un PNG transparent ne bloque plus l'export : il devient un lien", async () => {
    const definitions: TDocumentDefinitions[] = [];
    const doc = {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: dataUrl(patched(6)), alt: 'Capture' } }],
    };
    await docToPdfBlob('Captures', doc, undefined, async (definition) => {
      definitions.push(definition);
      return new Blob();
    });
    const text = JSON.stringify(definitions[0].content);
    expect(text).toContain('Capture');
    expect(text).not.toContain('"image":"data:image/png');
  });
});
