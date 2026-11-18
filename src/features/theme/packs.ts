import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readSavedLooks, type SavedLook } from '@/features/appearance/model';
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
 */

export const PACK_FORMAT = 'inkoi-pack';
export const PACK_VERSION = 1;
export const PACK_EXTENSION = '.inkoi-pack';

/** Bornes : un pack reste léger et ne peut pas saturer l'appareil (archive piégée). */
export const PACK_LIMITS = {
  /** Taille totale décompressée. */
  total: 30 * 1024 * 1024,
  /** Taille d'une image. */
  image: 2 * 1024 * 1024,
  images: 200,
} as const;

export interface PackImage {
  name: string;
  kind: 'svg' | 'png';
  data: Uint8Array;
}

export interface PackContent {
  name: string;
  /** Thème appliqué à l'import : le même rendu que chez son auteur. */
  theme: Theme;
  themes: Theme[];
  looks: SavedLook[];
  images: PackImage[];
}

export type PackErrorCode = 'notPack' | 'newerVersion' | 'tooLarge';
export class PackError extends Error {
  constructor(public code: PackErrorCode) {
    super(code);
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const isPng = (data: Uint8Array) => PNG_SIGNATURE.every((b, i) => data[i] === b);

/** Archive du pack. */
export function buildPack(content: PackContent): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const images = content.images.slice(0, PACK_LIMITS.images).map((image, i) => {
    const file = `images/${i + 1}.${image.kind}`;
    // Copie dans le `Uint8Array` de ce contexte : `fflate` reconnaît les fichiers par `instanceof`.
    files[file] = new Uint8Array(image.data);
    return { file, name: image.name, kind: image.kind };
  });
  const manifest = {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    name: content.name,
    theme: content.theme,
    themes: content.themes,
    looks: content.looks.map(({ name, look }) => ({ name, look })),
    images,
  };
  files['pack.json'] = new Uint8Array(strToU8(JSON.stringify(manifest, null, 2)));
  return zipSync(files, { level: 6 });
}

/**
 * Pack lu et vérifié : thèmes relus par `parseTheme`, styles par `readSavedLooks`, SVG assainis,
 * PNG reconnus à leur signature ; tout le reste est ignoré. Lève `PackError` si l'archive n'est
 * pas un pack, vient d'une version plus récente ou dépasse les bornes.
 */
export function readPack(bytes: Uint8Array): PackContent {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      // Tailles annoncées vérifiées avant de décompresser (archive piégée).
      filter: (file) => {
        total += file.originalSize;
        if (file.originalSize > PACK_LIMITS.total || total > PACK_LIMITS.total)
          throw new PackError('tooLarge');
        return file.name === 'pack.json' || /^images\/\d+\.(svg|png)$/.test(file.name);
      },
    });
  } catch (e) {
    throw e instanceof PackError ? e : new PackError('notPack');
  }
  const raw = files['pack.json'];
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

  const images: PackImage[] = [];
  for (const entry of (Array.isArray(manifest.images) ? manifest.images : []).slice(
    0,
    PACK_LIMITS.images,
  )) {
    const e = (entry ?? {}) as { file?: unknown; name?: unknown; kind?: unknown };
    const data = typeof e.file === 'string' ? files[e.file] : undefined;
    if (!data || data.length > PACK_LIMITS.image) continue;
    const name = typeof e.name === 'string' ? e.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    if (e.kind === 'svg' && String(e.file).endsWith('.svg')) {
      try {
        images.push({ name, kind: 'svg', data: strToU8(sanitizeSvg(strFromU8(data))) });
      } catch {
        // SVG illisible : ignoré.
      }
    } else if (e.kind === 'png' && String(e.file).endsWith('.png') && isPng(data)) {
      images.push({ name, kind: 'png', data });
    }
  }
  return {
    name:
      typeof manifest.name === 'string'
        ? manifest.name.replace(/\s+/g, ' ').trim().slice(0, 60)
        : '',
    theme: parseTheme(manifest.theme),
    themes: readPersonalThemes(manifest.themes),
    looks: readSavedLooks(manifest.looks),
    images,
  };
}
