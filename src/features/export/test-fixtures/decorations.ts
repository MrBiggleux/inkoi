// Carnet et document décorés, fabriqués pour les essais des exports (#664). Aucune donnée réelle :
// un PNG transparent calculé, un SVG écrit à la main, des décorations posées à des places connues.
import { zlibSync } from 'fflate';
import type { Decoration, DecorType, Tone } from '@/features/decor/model';
import type { NotebookContent } from '@/lib/types';
import { line } from './notebookExports';

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function chunk(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (const b of out.subarray(4, 8 + data.length)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

/** PNG RVBA 8 bits (avec transparence), tel qu'un autocollant acheté ou importé. */
export function rgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Pixels de l'autocollant : 8 × 4, un rouge dont l'opacité croît de gauche à droite. */
export const STICKER = { width: 8, height: 4 } as const;
export const STICKER_RGBA = Uint8Array.from(
  { length: STICKER.width * STICKER.height * 4 },
  (_, i) =>
    [220, 30, 60, Math.round((((i >> 2) % STICKER.width) / (STICKER.width - 1)) * 255)][i % 4],
);
export const STICKER_PNG = rgbaPng(STICKER.width, STICKER.height, STICKER_RGBA);
export const STICKER_BASE64 = btoa(String.fromCharCode(...STICKER_PNG));

/** SVG importé, déjà assaini (`sanitizeSvg`) : 40 × 20 par son `viewBox`. */
export const BADGE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" rx="6" fill="#2e7d55"/></svg>';

/** Pièces jointes de l'essai : un PNG, un SVG, et une image dont le fichier manque. */
export const STICKER_REF = '11111111-1111-4111-8111-111111111111.png';
export const BADGE_REF = '22222222-2222-4222-8222-222222222222.svg';
export const LOST_REF = '99999999-9999-4999-8999-999999999999.png';

export const deco = (
  id: string,
  type: DecorType,
  ref: string,
  tone: Tone,
  x: number,
  y: number,
  size: number,
  rotate = 0,
): Decoration => ({ id, type, ref, tone, x, y, size, rotate });

const LANDSCAPE = { width: 841.89, height: 595.28 };

/** Décorations de la première page : un motif de chaque sorte, et la même image posée deux fois. */
export const FIRST: Decoration[] = [
  deco('star', 'sticker', 'star', 'accent', 200, 300, 110),
  deco('washi', 'washi', 'stripes', 'ok', 500, 120, 260, -4),
  deco('stamp', 'stamp', 'favorite', 'error', 760, 400, 180, -6),
  deco('date', 'stamp', 'date:2026-12-16', 'muted', 300, 600, 180),
  deco('img1', 'image', STICKER_REF, 'accent', 400, 900, 220, 30),
  deco('img2', 'image', STICKER_REF, 'accent', 700, 1000, 110),
];
/** Seconde page, en paysage : la même image une troisième fois, un SVG, une image perdue. */
export const SECOND: Decoration[] = [
  deco('check', 'sticker', 'check', 'warn', 800, 500, 150, 15),
  deco('img3', 'image', STICKER_REF, 'accent', 300, 300, 300, -20),
  deco('badge', 'image', BADGE_REF, 'accent', 600, 200, 200),
  deco('lost', 'image', LOST_REF, 'accent', 500, 500, 200),
];

/** Carnet décoré : un A4 puis une page en paysage (ADR 0022), de l'encre sous les décorations. */
export const DECORATED: NotebookContent = {
  paper: 'lined',
  paperColor: 'white',
  pages: [
    { id: 'p1', strokes: [line('s1', 100, 100, 300)], decorations: FIRST },
    { id: 'p2', size: LANDSCAPE, strokes: [line('s2', 100, 600, 500)], decorations: SECOND },
  ],
};

/** Rapport hauteur / largeur attendu de chaque décoration (motifs : `ASPECT` ; images : le leur). */
export const RATIO: Record<string, number> = {
  star: 1,
  check: 1,
  washi: 0.2,
  stamp: 0.42,
  date: 0.42,
  img1: 0.5,
  img2: 0.5,
  img3: 0.5,
  badge: 0.5,
};

/** Place d'une décoration relue dans un dessin : centre, taille et rotation, en unités de page. */
export interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
}

/**
 * Relit `translate(x y) rotate(r) scale(k) translate(-w/2 -h/2)` : le centre, la rotation, et la
 * taille dessinée (`k` fois la taille propre du motif ou de l'image).
 */
export function placed(transform: string | null): Placed {
  const m =
    /^translate\(([-\d.]+) ([-\d.]+)\)(?: rotate\(([-\d.]+)\))? scale\(([-\d.]+)\) translate\(([-\d.]+) ([-\d.]+)\)$/.exec(
      transform ?? '',
    );
  // i18n-ignore : message d'un essai, jamais affiché.
  if (!m) throw new Error(`transformation illisible : ${transform}`);
  const k = Number(m[4]);
  return {
    x: Number(m[1]),
    y: Number(m[2]),
    rotate: Number(m[3] ?? 0),
    width: -2 * Number(m[5]) * k,
    height: -2 * Number(m[6]) * k,
  };
}

/** Place attendue d'une décoration : celle de l'écran (`DecorLayer`). */
export const expected = (d: Decoration): Placed => ({
  x: d.x,
  y: d.y,
  rotate: d.rotate,
  width: d.size,
  height: d.size * RATIO[d.id],
});
