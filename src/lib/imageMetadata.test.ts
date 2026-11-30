import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stripImageMetadata } from './imageMetadata';

/*
 * Suite de cas partagée avec le cœur (`import/metadata.rs`) : mêmes fichiers d'essai, mêmes octets
 * attendus. Ce sont de vraies images (ImageIO de macOS, libwebp) portant une position GPS, un
 * appareil, un auteur, des dates : voir le LISEZMOI du dossier.
 *
 * `IMAGE_METADATA_BLESS=1` réécrit les sorties attendues. À ne faire qu'après avoir vérifié, dans
 * un vrai décodeur, que l'image est la même (voir le LISEZMOI).
 */
const dir = resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/image_metadata');
interface Case {
  file: string;
  clean: boolean;
  orientation?: number;
  profile?: boolean;
  note: string;
}
const { absent, cases } = JSON.parse(readFileSync(resolve(dir, 'cases.json'), 'utf8')) as {
  absent: string[];
  cases: Case[];
};
const read = (name: string) => new Uint8Array(readFileSync(resolve(dir, name)));
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const bless = process.env.IMAGE_METADATA_BLESS === '1';

/** Bloc EXIF réduit à l'orientation, tel que le nettoyage l'écrit. */
const orientationBlock = (orientation: number) =>
  latin1(Uint8Array.of(0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation));

/*
 * Lecteur de structure propre au test, écrit sans regarder le nettoyage : il découpe un fichier en
 * unités (segments et données de balayage d'un JPEG, blocs d'un PNG, d'un WebP, d'un GIF). Il sert
 * à l'invariant : dans la sortie attendue, tout ce qui porte l'image est recopié de l'entrée, tel
 * quel et dans l'ordre. Les sorties attendues étant aussi celles du cœur, l'invariant vaut pour lui.
 */
interface Unit {
  /** Nature de l'unité ; `image` : elle porte l'image (ou la façon de la lire). */
  kind: string;
  image: boolean;
  bytes: Uint8Array;
}
const text = (b: Uint8Array, from: number, to: number) => latin1(b.subarray(from, to));
const be = (b: Uint8Array, at: number, size: number) => {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + b[at + i];
  return value;
};
const le = (b: Uint8Array, at: number, size: number) => {
  let value = 0;
  for (let i = size - 1; i >= 0; i--) value = value * 256 + b[at + i];
  return value;
};

function units(b: Uint8Array): Unit[] {
  const out: Unit[] = [];
  const push = (kind: string, image: boolean, from: number, to: number) =>
    out.push({ kind, image, bytes: b.subarray(from, to) });
  if (b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p < b.length) {
      let q = p + 1;
      while (b[q] === 0xff) q++;
      const marker = b[q];
      const kind = marker.toString(16);
      if (marker === 0xd9) {
        push(kind, true, p, q + 1);
        break;
      }
      const end = q + 1 + be(b, q + 1, 2);
      // Segments d'application et commentaires : des métadonnées, sauf le segment « Adobe ».
      const app = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
      push(app ? `${kind}:${text(b, q + 3, q + 8)}` : kind, !app || marker === 0xee, p, end);
      p = end;
      if (marker !== 0xda) continue;
      // Données du balayage : jusqu'au prochain marqueur qui n'est ni 00, ni RSTn, ni remplissage.
      let s = p;
      while (s < b.length - 1) {
        const next = b[s + 1];
        if (b[s] === 0xff && next !== 0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) break;
        s++;
      }
      push('balayage', true, p, s);
      p = s;
    }
  } else if (b[0] === 0x89) {
    for (let p = 8; p < b.length;) {
      const end = p + 12 + be(b, p, 4);
      const kind = text(b, p + 4, p + 8);
      push(kind, kind[0] === kind[0].toUpperCase(), p, end);
      p = end;
      if (kind === 'IEND') break;
    }
  } else if (text(b, 0, 4) === 'RIFF') {
    const total = le(b, 4, 4) + 8;
    for (let p = 12; p < total;) {
      const size = le(b, p + 4, 4);
      const kind = text(b, p, p + 4);
      push(kind, !['VP8X', 'EXIF', 'XMP '].includes(kind), p, p + 8 + size);
      p += 8 + size + (size & 1);
    }
  } else {
    const colors = (packed: number) => (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0);
    const blocks = (p: number) => {
      while (b[p] !== 0) p += 1 + b[p];
      return p + 1;
    };
    let p = 13 + colors(b[10]);
    push('en-tête', true, 0, p);
    while (b[p] !== 0x3b) {
      const image = b[p] === 0x2c;
      const end = image ? blocks(p + 10 + colors(b[p + 9]) + 1) : blocks(p + 2);
      const label = image ? 'image' : b[p + 1].toString(16);
      // Réglage d'une image (durée, transparence) et texte brut : ils changent l'affichage.
      push(label, image || label === 'f9' || label === '1', p, end);
      p = end;
    }
    push('fin', true, p, p + 1);
  }
  return out;
}

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

describe('métadonnées retirées, image intacte (cas partagés avec le cœur)', () => {
  it('invariant : ce qui porte l’image est recopié de l’entrée, tel quel et dans l’ordre', () => {
    const formats = cases.filter((c) => c.clean && /\.(jpg|png|webp|gif)$/.test(c.file));
    expect(formats.length).toBeGreaterThanOrEqual(19);
    for (const item of formats) {
      const source = units(read(item.file));
      const cleaned = units(read(`attendu/${item.file}`));
      // 1. Les unités qui portent l'image : les mêmes, dans le même ordre, octet pour octet.
      const image = (list: Unit[]) => list.filter((unit) => unit.image);
      expect(
        image(cleaned).map((u) => u.kind),
        item.file,
      ).toEqual(image(source).map((u) => u.kind));
      image(cleaned).forEach((unit, index) =>
        expect(same(unit.bytes, image(source)[index].bytes), `${item.file} ${unit.kind}`).toBe(
          true,
        ),
      );
      // 2. Le reste de la sortie vient aussi de l'entrée, sauf ce que le nettoyage écrit lui-même :
      //    l'orientation seule, et l'en-tête étendu d'un WebP (ses drapeaux).
      for (const unit of cleaned.filter((u) => !u.image)) {
        const written = /^e1:Exif|^eXIf$|^EXIF$|^VP8X$/.test(unit.kind);
        const copied = source.some((from) => same(from.bytes, unit.bytes));
        expect(written || copied, `${item.file} ${unit.kind}`).toBe(true);
        if (written && unit.kind !== 'VP8X') expect(unit.bytes.length).toBeLessThanOrEqual(38);
      }
    }
  });

  for (const item of cases.filter((c) => c.clean)) {
    it(`${item.file} : ${item.note}`, () => {
      const source = read(item.file);
      const cleaned = stripImageMetadata(source);
      expect(cleaned).not.toBeNull();
      const expected = resolve(dir, 'attendu', item.file);
      if (bless) writeFileSync(expected, cleaned!);
      expect(existsSync(expected)).toBe(true);
      expect(Buffer.from(cleaned!).equals(readFileSync(expected))).toBe(true);
      // Plus aucune trace : ni position, ni appareil, ni auteur, ni date, ni légende.
      const text = latin1(cleaned!);
      expect(absent.filter((mark) => text.includes(mark))).toEqual([]);
      // Ce qui change le rendu est resté : l'orientation, seule dans son bloc, et le profil.
      expect(text.includes('Exif') || text.includes('eXIf') || text.includes('EXIF')).toBe(
        (item.orientation ?? 0) > 1,
      );
      if (item.orientation) expect(text).toContain(orientationBlock(item.orientation));
      expect(/ICC_PROFILE|iCCP|ICCP/.test(text)).toBe(item.profile);
      expect(cleaned!.length).toBeLessThanOrEqual(source.length);
      // Déjà nettoyée : rien ne bouge.
      expect(Buffer.from(stripImageMetadata(cleaned!)!).equals(Buffer.from(cleaned!))).toBe(true);
    });
  }

  for (const item of cases.filter((c) => !c.clean)) {
    it(`${item.file} : ${item.note}`, () => {
      expect(stripImageMetadata(read(item.file))).toBeNull();
    });
  }

  it('les fichiers d’essai portent bien ce que le nettoyage doit retirer', () => {
    const marked = cases.filter((c) => /gps|suite|textes|commentee/.test(c.file) && c.clean);
    expect(marked.length).toBeGreaterThan(8);
    for (const item of marked)
      expect(absent.some((mark) => latin1(read(item.file)).includes(mark))).toBe(true);
  });

  it('structure abîmée : jamais de fichier réécrit à moitié', () => {
    const png = read('capture-gps.png');
    // Bloc qui annonce plus qu'il n'y a, fichier sans fin, premier bloc qui n'est pas IHDR.
    expect(stripImageMetadata(png.subarray(0, png.length - 20))).toBeNull();
    expect(stripImageMetadata(png.subarray(0, 8 + 25))).toBeNull();
    const webp = read('photo-gps.webp');
    expect(stripImageMetadata(webp.subarray(0, webp.length - 3))).toBeNull();
    const gif = read('animation.gif');
    expect(stripImageMetadata(gif.subarray(0, gif.length - 1))).toBeNull();
    // JPEG coupé dans ses données d'image : l'en-tête se lit, les métadonnées sont retirées et
    // les données restent comme elles sont.
    const jpeg = read('photo-gps.jpg');
    const cut = stripImageMetadata(jpeg.subarray(0, jpeg.length - 40))!;
    expect(latin1(cut)).not.toContain('Fairphone');
    expect(Buffer.from(cut.subarray(-30)).equals(Buffer.from(jpeg.subarray(-70, -40)))).toBe(true);
  });
});
