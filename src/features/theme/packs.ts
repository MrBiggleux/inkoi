import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { readSavedLooks, type SavedLook } from '@/features/appearance/model';
import { MAX_LABEL, MAX_LIBRARY_IMAGES, MAX_NAME, MAX_TAGS } from '@/features/decor/collections';
import { sanitizeSvg } from '@/features/decor/sanitizeSvg';
import { readPersonalThemes } from './personal';
import { parseTheme, type Theme } from './tokens';

/**
 * Pack d'apparence (#92, reprend #8) : une archive zip `.inkoi-pack` qui réunit le thème actif,
 * des thèmes personnels, des styles de page (police, papier, accent, largeur, fond) et des
 * images de décoration. Les polices sont celles embarquées dans Inkoi (#90) : un thème les
 * nomme, le pack n'a pas à les porter. Logique pure, testée (`packs.test.ts`).
 *
 * ```text
 * pack.json        format, version, nom, thème actif, thèmes, styles, liste des images
 * images/1.svg     images de décoration (SVG assaini ou PNG)
 * ```
 *
 * **Versions du format** (#663). La version 1 est celle que lit toute version d'Inkoi : un thème,
 * 200 images et 30 Mo au plus. Un pack qui sort de ces bornes (pas de thème, davantage d'images)
 * est écrit en version 2, qu'une ancienne version refuse proprement (« pack plus récent ») au
 * lieu de le lire à moitié : elle couperait la liste à 200 images en silence, et remplacerait le
 * thème en place par le thème par défaut. Un pack qui tient dans les bornes reste en version 1.
 * Chaque image peut porter sa collection, ses étiquettes et son empreinte : champs en plus, que la
 * version 1 ignore.
 */

export const PACK_FORMAT = 'inkoi-pack';
export const PACK_VERSION = 2;
export const PACK_EXTENSION = '.inkoi-pack';

/** Bornes de la version 1 : ce que toute version d'Inkoi sait lire. */
export const PACK_LIMITS_V1 = {
  total: 30 * 1024 * 1024,
  image: 2 * 1024 * 1024,
  images: 200,
} as const;

/** Bornes : un pack ne peut pas saturer l'appareil (archive piégée). */
export const PACK_LIMITS = {
  /** Taille totale décompressée. */
  total: 300 * 1024 * 1024,
  /** Taille d'une image. */
  image: 2 * 1024 * 1024,
  /** Autant que la bibliothèque en reçoit. */
  images: MAX_LIBRARY_IMAGES,
  /** Entrées de l'archive. */
  entries: MAX_LIBRARY_IMAGES + 100,
} as const;

/** Ce que le pack dit d'une image, hors de ses octets. */
export interface PackImageInfo {
  name: string;
  kind: 'svg' | 'png';
  collection?: string;
  tags?: string[];
  /** Empreinte du fichier d'origine : réimporter le pack ne fait pas de doublon. */
  hash?: string;
}

export interface PackImage extends PackImageInfo {
  data: Uint8Array;
}

/** Image listée par `pack.json`, pas encore décompressée. */
export interface PackEntry extends PackImageInfo {
  file: string;
}

interface PackBase {
  name: string;
  /**
   * Thème appliqué à l'import : le même rendu que chez son auteur. `null` : le pack n'en porte
   * pas (des images seules), le thème en place est gardé.
   */
  theme: Theme | null;
  themes: Theme[];
  looks: SavedLook[];
}

export interface PackContent extends PackBase {
  images: PackImage[];
}

/** Pack ouvert : son manifeste lu, ses images encore dans l'archive (`readPackImages`). */
export interface PackManifest extends PackBase {
  entries: PackEntry[];
}

export type PackErrorCode = 'notPack' | 'newerVersion' | 'tooLarge';
export class PackError extends Error {
  constructor(public code: PackErrorCode) {
    super(code);
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const isPng = (data: Uint8Array) => PNG_SIGNATURE.every((b, i) => data[i] === b);
const IMAGE_FILE = /^images\/\d+\.(svg|png)$/;

const text = (value: unknown, max: number) =>
  typeof value === 'string'
    ? value
        .replace(/[\p{Cc}\s]+/gu, ' ')
        .trim()
        .slice(0, max)
    : '';

/** Version qu'exige ce contenu : 1 tant qu'une ancienne version d'Inkoi le lirait en entier. */
export function packVersion(content: PackContent): 1 | 2 {
  let total = 0;
  for (const image of content.images) total += image.data.length;
  return content.theme &&
    content.images.length <= PACK_LIMITS_V1.images &&
    total <= PACK_LIMITS_V1.total - 1024 * 1024
    ? 1
    : 2;
}

/**
 * Archive du pack. Rien n'est coupé : un contenu qui dépasse les bornes lève `PackError`
 * (`tooLarge`), à l'appelant de le dire avant d'écrire.
 */
export function buildPack(content: PackContent): Uint8Array {
  if (content.images.length > PACK_LIMITS.images) throw new PackError('tooLarge');
  const files: Zippable = {};
  let total = 0;
  const images = content.images.map((image, i) => {
    if (image.data.length > PACK_LIMITS.image) throw new PackError('tooLarge');
    total += image.data.length;
    if (total > PACK_LIMITS.total) throw new PackError('tooLarge');
    const file = `images/${i + 1}.${image.kind}`;
    // Copie dans le `Uint8Array` de ce contexte : `fflate` reconnaît les fichiers par `instanceof`.
    // Un PNG est déjà compressé : rangé tel quel, il ne coûte que sa copie.
    files[file] = [new Uint8Array(image.data), { level: image.kind === 'png' ? 0 : 6 }];
    const entry: PackEntry = { file, name: image.name, kind: image.kind };
    if (image.collection) entry.collection = image.collection;
    if (image.tags?.length) entry.tags = image.tags;
    if (image.hash) entry.hash = image.hash;
    return entry;
  });
  const manifest = {
    format: PACK_FORMAT,
    version: packVersion(content),
    name: content.name,
    ...(content.theme ? { theme: content.theme } : {}),
    themes: content.themes,
    looks: content.looks.map(({ name, look }) => ({ name, look })),
    images,
  };
  files['pack.json'] = [new Uint8Array(strToU8(JSON.stringify(manifest, null, 2))), { level: 6 }];
  return zipSync(files);
}

/** Décompresse les fichiers voulus du pack, tailles annoncées vérifiées avant (archive piégée). */
function unpack(bytes: Uint8Array, wanted: (name: string) => boolean): Record<string, Uint8Array> {
  let total = 0;
  let entries = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        if (++entries > PACK_LIMITS.entries) throw new PackError('tooLarge');
        // Seuls `pack.json` et `images/<n>.<ext>` comptent : le reste n'est jamais lu.
        const image = IMAGE_FILE.test(file.name);
        if (!image && file.name !== 'pack.json') return false;
        const size = Math.max(file.originalSize, file.size);
        total += size;
        if (total > PACK_LIMITS.total) throw new PackError('tooLarge');
        // Une image trop lourde est laissée de côté, sans être décompressée.
        if (image && size > PACK_LIMITS.image) return false;
        return wanted(file.name);
      },
    });
  } catch (e) {
    throw e instanceof PackError ? e : new PackError('notPack');
  }
}

/**
 * Ouvre un pack : son manifeste, vérifié, sans décompresser ses images. Thèmes relus par
 * `parseTheme`, styles par `readSavedLooks` ; tout le reste est ignoré. Lève `PackError` si
 * l'archive n'est pas un pack, vient d'une version plus récente ou dépasse les bornes.
 */
export function openPack(bytes: Uint8Array): PackManifest {
  const raw = unpack(bytes, (name) => name === 'pack.json')['pack.json'];
  if (!raw) throw new PackError('notPack');
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(strFromU8(raw)) as Record<string, unknown>;
  } catch {
    throw new PackError('notPack');
  }
  if (manifest?.format !== PACK_FORMAT) throw new PackError('notPack');
  if (typeof manifest.version !== 'number' || manifest.version > PACK_VERSION)
    throw new PackError('newerVersion');

  const listed = Array.isArray(manifest.images) ? manifest.images : [];
  if (listed.length > PACK_LIMITS.images) throw new PackError('tooLarge');
  const entries: PackEntry[] = [];
  const seen = new Set<string>();
  for (const item of listed) {
    const e = (item ?? {}) as Record<string, unknown>;
    if (typeof e.file !== 'string' || !IMAGE_FILE.test(e.file) || seen.has(e.file)) continue;
    if ((e.kind !== 'svg' && e.kind !== 'png') || !e.file.endsWith(`.${e.kind}`)) continue;
    seen.add(e.file);
    const entry: PackEntry = { file: e.file, name: text(e.name, MAX_NAME), kind: e.kind };
    const collection = text(e.collection, MAX_NAME);
    if (collection) entry.collection = collection;
    const tags = (Array.isArray(e.tags) ? e.tags : [])
      .map((tag) => text(tag, MAX_LABEL))
      .filter(Boolean)
      .slice(0, MAX_TAGS);
    if (tags.length) entry.tags = tags;
    if (typeof e.hash === 'string' && /^[0-9a-f]{8,64}$/.test(e.hash)) entry.hash = e.hash;
    entries.push(entry);
  }
  return {
    name: text(manifest.name, MAX_NAME),
    // Sans thème (ni `null`, ni absent ne sont un thème) : celui de l'appareil reste en place.
    theme: manifest.theme && typeof manifest.theme === 'object' ? parseTheme(manifest.theme) : null,
    themes: readPersonalThemes(manifest.themes),
    looks: readSavedLooks(manifest.looks),
    entries,
  };
}

/**
 * Images d'un lot d'entrées : SVG assainis (`sanitizeSvg`), PNG reconnus à leur signature. Une
 * image absente, trop lourde, déguisée ou illisible manque dans le résultat.
 */
export function readPackImages(bytes: Uint8Array, entries: readonly PackEntry[]): PackImage[] {
  const wanted = new Set(entries.map((entry) => entry.file));
  const files = unpack(bytes, (name) => wanted.has(name));
  const images: PackImage[] = [];
  for (const { file, ...info } of entries) {
    const data = files[file];
    if (!data || data.length > PACK_LIMITS.image) continue;
    if (info.kind === 'svg') {
      try {
        images.push({ ...info, data: strToU8(sanitizeSvg(strFromU8(data))) });
      } catch {
        // SVG illisible : ignoré.
      }
    } else if (isPng(data)) images.push({ ...info, data });
  }
  return images;
}

/** Pack lu en entier (petits packs, essais) : `openPack` puis toutes ses images. */
export function readPack(bytes: Uint8Array): PackContent {
  const { entries, ...pack } = openPack(bytes);
  return { ...pack, images: readPackImages(bytes, entries) };
}
