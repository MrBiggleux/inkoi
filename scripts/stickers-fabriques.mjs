// Fabrique des zips de stickers de même forme que le cas réel de l'issue #663, pour essayer
// l'import de collections (« Mes images ») sans aucune image du commerce : tout est DESSINÉ ici
// (formes géométriques, chiffres à sept segments).
//
//   node scripts/stickers-fabriques.mjs <dossier de sortie> [--petit]
//
// Cinq zips, dix couleurs de 168 images (formes, icônes, numéros, post-it, cadres photo),
// 42 titres, 31 planches de 3336 × 4190 px à la racine des dossiers de couleur, des entrées
// `__MACOSX/` et `.DS_Store`, des noms accentués en NFD dont un zip sur deux sans le drapeau
// UTF-8 (comme un zip de macOS), des noms de dossiers irréguliers (`Icone` / `Icones`,
// `Forme` / `Formes`), des noms de deux mots (« Vert menthe », écrit aussi « Vert Menthe »), un
// type écrit tantôt « Cadre photo », tantôt « Cadre-photo », et des entrées rangées dans un ordre
// quelconque. 1 722 images et 67 Mo en tout ; une dizaine de minutes de calcul. `--petit` :
// 164 images, 20 secondes.
//
// Les mesures de docs/PERFORMANCE.md (« Collections de stickers ») sont faites sur ce jeu.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const small = process.argv.includes('--petit');
if (!out) throw new Error('usage : node scripts/stickers-fabriques.mjs <dossier> [--petit]');
mkdirSync(out, { recursive: true });

/* ── PNG ─────────────────────────────────────────────────────────────── */
const be32 = (n) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  return Buffer.concat([be32(data.length), body, be32(crc32(body))]);
}
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG RVBA 8 bits. `pixels` : Uint8Array de 4 × largeur × hauteur. */
function pngRgba(width, height, pixels, level = 6) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(pixels.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.concat([be32(width), be32(height), Buffer.from([8, 6, 0, 0, 0])]);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG en palette avec transparence (`tRNS`), à partir de pixels RVBA à peu de couleurs. */
function pngPalette(width, height, pixels) {
  const index = new Map();
  const palette = [];
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const key =
        ((pixels[at] << 24) | (pixels[at + 1] << 16) | (pixels[at + 2] << 8) | pixels[at + 3]) >>>
        0;
      let i = index.get(key);
      if (i === undefined) {
        i = palette.length;
        if (i > 255) throw new Error('trop de couleurs pour une palette');
        index.set(key, i);
        palette.push(key);
      }
      raw[y * (width + 1) + 1 + x] = i;
    }
  }
  const plte = Buffer.alloc(palette.length * 3);
  const trns = Buffer.alloc(palette.length);
  palette.forEach((key, i) => {
    plte[i * 3] = key >>> 24;
    plte[i * 3 + 1] = (key >>> 16) & 255;
    plte[i * 3 + 2] = (key >>> 8) & 255;
    trns[i] = key & 255;
  });
  const ihdr = Buffer.concat([be32(width), be32(height), Buffer.from([8, 3, 0, 0, 0])]);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('PLTE', plte),
    chunk('tRNS', trns),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ── Dessin : distances signées ──────────────────────────────────────── */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sdCircle = (x, y, r) => Math.hypot(x, y) - r;
const sdBox = (x, y, w, h, r) => {
  const dx = Math.abs(x) - w + r;
  const dy = Math.abs(y) - h + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
/** Polygone étoilé à `n` branches (rayon `r`, creux `k`). */
const sdStar = (x, y, r, n, k) => {
  const a = Math.atan2(y, x);
  const seg = (Math.PI * 2) / n;
  const local = Math.abs((((a % seg) + seg) % seg) - seg / 2) / (seg / 2);
  return Math.hypot(x, y) - r * (k + (1 - k) * local);
};
const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

/** Segments d'un chiffre à sept segments. */
const DIGITS = [
  'abcdef',
  'bc',
  'abged',
  'abgcd',
  'fgbc',
  'afgcd',
  'afgedc',
  'abc',
  'abcdefg',
  'abcdfg',
];
const SEGMENTS = {
  a: [0, -1, 0.5, 0.09],
  g: [0, 0, 0.5, 0.09],
  d: [0, 1, 0.5, 0.09],
  f: [-0.5, -0.5, 0.09, 0.5],
  b: [0.5, -0.5, 0.09, 0.5],
  e: [-0.5, 0.5, 0.09, 0.5],
  c: [0.5, 0.5, 0.09, 0.5],
};
const sdDigit = (x, y, digit) => {
  let d = Infinity;
  for (const s of DIGITS[digit]) {
    const [cx, cy, w, h] = SEGMENTS[s];
    d = Math.min(d, sdBox(x - cx, y - cy, w, h, 0.08));
  }
  return d;
};
const sdNumber = (x, y, n) => {
  const text = String(n);
  let d = Infinity;
  const step = 1.5;
  const start = (-(text.length - 1) * step) / 2;
  [...text].forEach((c, i) => (d = Math.min(d, sdDigit(x - (start + i * step), y, Number(c)))));
  return d;
};

/** Forme de l'image `i` d'un type, en coordonnées -1..1 (y vers le bas). */
function shape(type, i) {
  const base = shapeOf(type, i);
  // Un point propre à chaque numéro : deux images d'une série ne sont jamais le même fichier.
  const angle = i * 0.1309;
  const [mx, my] = [0.93 * Math.cos(angle), 0.93 * Math.sin(angle)];
  return (x, y) => Math.min(base(x, y), sdCircle(x - mx, y - my, 0.045));
}
function shapeOf(type, i) {
  const a = (i * 0.37) % (Math.PI * 2);
  if (type === 'forme') {
    const kind = i % 4;
    if (kind === 0) return (x, y) => sdCircle(x, y, 0.5 + (i % 7) * 0.05);
    if (kind === 1) return (x, y) => sdBox(...rot(x, y, a), 0.7, 0.4 + (i % 5) * 0.06, 0.15);
    if (kind === 2) return (x, y) => sdStar(...rot(x, y, a), 0.85, 5 + (i % 4), 0.5);
    return (x, y) => Math.abs(sdCircle(x, y, 0.6)) - 0.08 - (i % 6) * 0.02;
  }
  if (type === 'icone') {
    const n = 3 + (i % 6);
    return (x, y) =>
      Math.min(
        sdStar(...rot(x, y, a), 0.8, n, 0.35 + (i % 9) * 0.05),
        sdCircle(x, y, 0.2 + (i % 4) * 0.03),
      );
  }
  if (type === 'numero')
    return (x, y) => Math.max(sdCircle(x, y, 0.92), -(sdNumber(x * 2.6, y * 2.6, i) - 0.02));
  if (type === 'postit')
    return (x, y) =>
      Math.max(sdBox(x, y, 0.8, 0.8, 0.04), -(sdNumber((x - 0.3) * 6, (y + 0.45) * 6, i) - 0.02));
  // Titre : un bandeau, et un numéro découpé dedans.
  return (x, y) => Math.max(sdBox(x, y, 0.94, 0.7, 0.3), -(sdNumber(x * 3.2, y * 1.6, i) - 0.03));
}

/** Pixels RVBA d'une forme pleine, bord lissé ; `levels` : nombre de niveaux d'alpha. */
function draw(width, height, color, sdf, levels = 255) {
  const pixels = new Uint8Array(width * height * 4);
  const scale = 2 / Math.min(width, height);
  const edge = scale * 1.2;
  for (let y = 0; y < height; y++) {
    const py = (y - height / 2) * scale;
    for (let x = 0; x < width; x++) {
      const px = ((x - width / 2) * scale * Math.min(width, height)) / width;
      const d = sdf(width > height ? (x - width / 2) * (2 / width) : px, py);
      if (d > edge) continue;
      const alpha = clamp(0.5 - d / edge, 0, 1);
      const quant = Math.round(alpha * levels) / levels;
      // Liseré plus sombre près du bord.
      const dark = d > -0.06 ? 0.7 : 1;
      const at = (y * width + x) * 4;
      pixels[at] = Math.round(color[0] * dark);
      pixels[at + 1] = Math.round(color[1] * dark);
      pixels[at + 2] = Math.round(color[2] * dark);
      pixels[at + 3] = Math.round(quant * 255);
    }
  }
  return pixels;
}

/** Planche : une grille de formes sur un fond légèrement bruité (elle pèse lourd, comme une vraie). */
function sheet(width, height, color, seed) {
  const pixels = new Uint8Array(width * height * 4);
  let state = seed * 2654435761;
  const cell = 417;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      state = (state * 1664525 + 1013904223) >>> 0;
      const noise = (y % 4 === 0 && x % 4 === 0 ? state >>> 28 : 0) - 4;
      const cx = (x % cell) / cell - 0.5;
      const cy = (y % cell) / cell - 0.5;
      const inside = Math.hypot(cx, cy) < 0.36;
      pixels[at] = inside ? color[0] : clamp(246 + noise, 0, 255);
      pixels[at + 1] = inside ? color[1] : clamp(244 + noise, 0, 255);
      pixels[at + 2] = inside ? color[2] : clamp(238 + noise, 0, 255);
      pixels[at + 3] = 255;
    }
  }
  return pngRgba(width, height, pixels, 1);
}

/* ── Zip ─────────────────────────────────────────────────────────────── */
const le16 = (n) => Buffer.from([n & 255, (n >>> 8) & 255]);
const le32 = (n) => Buffer.from([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]);

/** Archive zip (entrées rangées telles quelles : un PNG est déjà compressé). */
function zip(entries, { utf8Flag }) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const bytes = Buffer.from(name, 'utf8');
    const flag = utf8Flag ? 0x0800 : 0;
    const crc = crc32(data);
    const local = Buffer.concat([
      le32(0x04034b50),
      le16(20),
      le16(flag),
      le16(0),
      le16(0),
      le16(0x21),
      le32(crc),
      le32(data.length),
      le32(data.length),
      le16(bytes.length),
      le16(0),
      bytes,
    ]);
    parts.push(local, data);
    central.push(
      Buffer.concat([
        le32(0x02014b50),
        le16(0x031e),
        le16(20),
        le16(flag),
        le16(0),
        le16(0),
        le16(0x21),
        le32(crc),
        le32(data.length),
        le32(data.length),
        le16(bytes.length),
        le16(0),
        le16(0),
        le16(0),
        le16(0),
        le32(0),
        le32(offset),
        bytes,
      ]),
    );
    offset += local.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.concat([
    le32(0x06054b50),
    le16(0),
    le16(0),
    le16(entries.length),
    le16(entries.length),
    le32(directory.length),
    le32(offset),
    le16(0),
  ]);
  return Buffer.concat([...parts, directory, end]);
}

/* ── Le jeu ──────────────────────────────────────────────────────────── */
const COLORS = [
  ['Bleu', [66, 133, 244]],
  ['Jaune', [244, 196, 48]],
  ['Rouge', [219, 68, 55]],
  ['Vert menthe', [52, 168, 83]],
  ['Rose', [236, 122, 172]],
  ['Violet', [142, 88, 214]],
  ['Orange', [245, 140, 40]],
  ['Gris', [128, 134, 139]],
  ['Marron', [141, 94, 60]],
  ['Vert anis', [150, 190, 40]],
];
// 168 images par couleur. Noms de dossiers irréguliers d'une couleur à l'autre.
const TYPES = [
  {
    key: 'forme',
    file: 'Forme',
    folders: ['Formes', 'Forme'],
    count: 48,
    size: [700, 700],
    palette: true,
  },
  {
    key: 'icone',
    file: 'Icone',
    folders: ['Icones', 'Icone'],
    count: 60,
    size: [700, 700],
    palette: false,
  },
  {
    key: 'numero',
    file: 'Numéro',
    folders: ['Numéros', 'Numéros'],
    count: 30,
    size: [700, 700],
    palette: true,
  },
  {
    key: 'postit',
    file: 'Post-it',
    folders: ['Post-it', 'Post-it'],
    count: 20,
    size: [2000, 2000],
    palette: false,
  },
  {
    // Une couleur sur dix l'écrit avec un trait d'union (`folderOf`). Ses dessins sont ceux des
    // formes, plus loin dans la série : aucun ne doit être un doublon d'une forme.
    key: 'forme',
    offset: 100,
    file: 'Cadre_photo',
    folders: ['Cadre photo', 'Cadre photo'],
    count: 10,
    size: [700, 700],
    palette: true,
  },
];
/** Nom du dossier d'un type pour une couleur : les écritures varient d'une couleur à l'autre. */
const folderOf = (type, c) =>
  type.file === 'Cadre_photo' && c === 6 ? 'Cadre-photo' : type.folders[c % 2];
/** La couleur telle qu'un dossier de type l'écrit : « Vert Menthe » une fois sur deux. */
const colorIn = (color, c) =>
  c % 2 ? color.replace(/ (\p{L})/gu, (_, letter) => ` ${letter.toUpperCase()}`) : color;
/** Mélange reproductible (l'ordre d'une archive est quelconque). */
function shuffle(list, seed) {
  let state = seed * 2654435761 + 1;
  for (let i = list.length - 1; i > 0; i--) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const j = state % (i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
const nfd = (text) => text.normalize('NFD');
const divide = small ? 12 : 1;

let images = 0;
let sheets = 0;
const zips = [];
for (let z = 0; z < 5; z++) {
  const entries = [];
  const hidden = [];
  for (const c of [z * 2, z * 2 + 1]) {
    const [color, rgb] = COLORS[c];
    const root = `Stickers_${c + 2}-${color}`;
    // Planches à la racine du dossier de couleur (3 ou 4 : 31 en tout).
    const planches = small ? 1 : c === 0 ? 4 : 3;
    for (let p = 1; p <= planches; p++) {
      const [w, h] = small ? [834, 1048] : [3336, 4190];
      entries.push({
        name: `${root}/Planche_${color}_${p}.png`,
        data: sheet(w, h, rgb, c * 10 + p),
      });
      sheets++;
    }
    for (const type of TYPES) {
      const folder = `${root}/${c + 2}-${colorIn(color, c)}_${nfd(folderOf(type, c))}`;
      const count = Math.max(2, Math.round(type.count / divide));
      for (let i = 1; i <= count; i++) {
        const [w, h] = small && type.size[0] > 700 ? [1000, 1000] : type.size;
        const pixels = draw(
          w,
          h,
          rgb,
          shape(type.key, i + (type.offset ?? 0)),
          type.palette ? 15 : 255,
        );
        const data = type.palette ? pngPalette(w, h, pixels) : pngRgba(w, h, pixels);
        const name = `${folder}/${nfd(type.file)}_${color}_${i}.png`;
        entries.push({ name, data });
        hidden.push({
          name: `__MACOSX/${folder}/._${nfd(type.file)}_${color}_${i}.png`,
          data: Buffer.alloc(120, 7),
        });
        images++;
      }
    }
    entries.push({ name: `${root}/.DS_Store`, data: Buffer.alloc(6148, 1) });
  }
  if (z === 0) {
    // Les titres : dans le premier zip, sous un dossier dont le nom porte une espace.
    const count = Math.max(2, Math.round(42 / divide));
    for (let i = 1; i <= count; i++) {
      const pixels = draw(1500, 450, [60, 60, 70], shape('titre', i));
      entries.push({
        name: `Stickers Titre/Stickers_0-Titres/Titre_${i}.png`,
        data: pngRgba(1500, 450, pixels),
      });
      images++;
    }
    entries.push({
      name: 'Stickers Titre/Lisez-moi.txt',
      data: Buffer.from('Images fabriquées pour les essais.\n'),
    });
  }
  const a = COLORS[z * 2][0];
  const b = COLORS[z * 2 + 1][0];
  const file = join(out, `Stickers_${a}-${b}.zip`);
  // Comme un zip de macOS : noms en UTF-8 décomposé (NFD), sans le drapeau UTF-8, un zip sur deux.
  const bytes = zip(shuffle([...entries, ...hidden], z + 1), { utf8Flag: z % 2 === 1 });
  writeFileSync(file, bytes);
  zips.push(
    `${file} : ${(bytes.length / 1048576).toFixed(1)} Mo, ${entries.length} entrées utiles`,
  );
}
console.log(zips.join('\n'));
console.log(`${images} images, ${sheets} planches`);
