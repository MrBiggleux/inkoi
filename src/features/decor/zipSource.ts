import { inflateSync } from 'fflate';

/**
 * Lecture d'un zip d'images (#663) sans jamais le charger en entier : un zip de boutique ou de
 * service de stockage peut dépasser 1 Go. Seul son répertoire, en fin de fichier, est lu pour
 * dresser la liste des images ; chaque image est ensuite lue et décompressée à la demande, par
 * tranches du fichier (`Blob.slice`). Zip64 compris. Logique pure, testée (`zipSource.test.ts`).
 *
 * Rien n'est écrit sur le disque : un chemin ne sert qu'à nommer et ranger une image. Une archive
 * piégée est pourtant refusée en entier, avant toute décompression : chemin qui sort de l'archive
 * (`../`, chemin absolu), trop d'entrées, répertoire démesuré. Une image est décompressée dans un
 * tampon de la taille que le répertoire annonce, elle-même bornée : une entrée qui ment sur sa
 * taille donne une image tronquée, comptée illisible, jamais une mémoire saturée.
 */

/** Bornes d'un zip : il ne peut pas saturer l'appareil. */
export const ZIP_LIMITS = {
  /** Entrées de l'archive, dossiers et fichiers cachés compris. */
  entries: 100_000,
  /** Taille du répertoire (lu en mémoire). */
  directory: 64 * 1024 * 1024,
  /** Taille annoncée d'une image ; plus lourde, elle est comptée et laissée de côté. */
  image: 30 * 1024 * 1024,
} as const;

export type ZipErrorCode = 'notZip' | 'tooManyFiles' | 'unsafePath' | 'tooLarge';
export class ZipError extends Error {
  constructor(public code: ZipErrorCode) {
    super(code);
  }
}

/** Fichier lu par tranches : un `File` choisi par l'utilisateur, ou des octets (essais). */
export interface ByteSource {
  size: number;
  read: (start: number, end: number) => Promise<Uint8Array>;
}

/** Tranches d'un `Blob` (`arrayBuffer`, ou `FileReader` là où il manque). */
export const blobSource = (blob: Blob): ByteSource => ({
  size: blob.size,
  read(start, end) {
    const slice = blob.slice(start, end);
    if (typeof slice.arrayBuffer === 'function')
      return slice.arrayBuffer().then((buffer) => new Uint8Array(buffer));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(slice);
    });
  },
});

export const bytesSource = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: async (start, end) => bytes.subarray(start, end),
});

export interface ZipImage {
  /** Chemin lisible : séparateur « / », accents recomposés (NFC). */
  path: string;
  /** Taille annoncée, décompressée. */
  size: number;
  /** Taille dans l'archive, et place de son en-tête. */
  packed: number;
  offset: number;
  /** 0 : rangée telle quelle ; 8 : compressée (deflate). Autre chose ne se lit pas. */
  method: number;
  encrypted: boolean;
}

export interface ZipListing {
  images: ZipImage[];
  /** Images trop lourdes (`ZIP_LIMITS.image`), laissées de côté. */
  tooLarge: number;
}

/** Extensions des images qu'un import accepte (les mêmes que pour une image seule). */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg'] as const;
export const isImageName = (name: string) =>
  IMAGE_EXTENSIONS.some((extension) => name.toLowerCase().endsWith(`.${extension}`));

/**
 * Nom d'une entrée. macOS écrit ses noms en UTF-8 sans toujours poser le drapeau UTF-8 du zip :
 * si les octets forment de l'UTF-8 valide, c'est lui qui est lu ; sinon chaque octet est un
 * caractère (Latin-1). Les accents décomposés (NFD, « e » + « ́ ») sont recomposés.
 */
export function entryPath(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  }
  return text.replace(/\\/g, '/').normalize('NFC');
}

/** Le chemin sort-il de l'archive ? (`../`, chemin absolu, lettre de lecteur, octet nul.) */
function unsafe(path: string): boolean {
  return (
    path.startsWith('/') ||
    /^[A-Za-z]:/.test(path) ||
    path.includes('\u0000') ||
    path.split('/').some((segment) => segment === '..')
  );
}

/** Dossiers et fichiers que les systèmes ajoutent : `__MACOSX/`, `.DS_Store`, fichiers cachés. */
const hidden = (path: string) =>
  path.split('/').some((segment) => segment.startsWith('.') || segment === '__MACOSX');

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
/** Entier de 64 bits ; au-delà de ce qu'un nombre porte sans erreur, l'archive est refusée. */
const u64 = (b: Uint8Array, at: number) => {
  const high = u32(b, at + 4);
  if (high > 0x1fffff) throw new ZipError('notZip');
  return high * 0x1_0000_0000 + u32(b, at);
};

const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** Fin de fichier lue pour trouver le répertoire : la fin d'archive, son commentaire, le repère Zip64. */
const TAIL = 22 + 0xffff + 20;

/** Place et taille du répertoire, lues en fin de fichier (Zip64 compris). */
async function findDirectory(source: ByteSource) {
  const start = Math.max(0, source.size - TAIL);
  const tail = await source.read(start, source.size);
  let end = tail.length - 22;
  while (end >= 0 && u32(tail, end) !== END) end--;
  if (end < 0) throw new ZipError('notZip');
  let entries = u16(tail, end + 10);
  let size = u32(tail, end + 12);
  let offset = u32(tail, end + 16);
  // Zip64 : le repère précède la fin d'archive et dit où est la vraie.
  if (end >= 20 && u32(tail, end - 20) === LOCATOR64) {
    const at = u64(tail, end - 20 + 8);
    const record = await source.read(at, at + 56);
    if (record.length < 56 || u32(record, 0) !== END64) throw new ZipError('notZip');
    entries = u64(record, 32);
    size = u64(record, 40);
    offset = u64(record, 48);
  }
  if (entries > ZIP_LIMITS.entries) throw new ZipError('tooManyFiles');
  if (size > ZIP_LIMITS.directory) throw new ZipError('tooLarge');
  if (offset + size > source.size) throw new ZipError('notZip');
  return { entries, size, offset };
}

/**
 * Images d'un zip, sans rien décompresser : seul le répertoire est lu. Lève `ZipError` pour une
 * archive illisible ou piégée.
 */
export async function listZip(source: ByteSource): Promise<ZipListing> {
  try {
    const { entries, size, offset } = await findDirectory(source);
    const directory = await source.read(offset, offset + size);
    const listing: ZipListing = { images: [], tooLarge: 0 };
    const seen = new Set<string>();
    let at = 0;
    for (let i = 0; i < entries; i++) {
      if (at + 46 > directory.length || u32(directory, at) !== CENTRAL)
        throw new ZipError('notZip');
      const flags = u16(directory, at + 8);
      const method = u16(directory, at + 10);
      let packed = u32(directory, at + 20);
      let unpacked = u32(directory, at + 24);
      const nameLength = u16(directory, at + 28);
      const extraLength = u16(directory, at + 30);
      const commentLength = u16(directory, at + 32);
      let local = u32(directory, at + 42);
      const nameAt = at + 46;
      const extraAt = nameAt + nameLength;
      at = extraAt + extraLength + commentLength;
      if (at > directory.length) throw new ZipError('notZip');
      // Zip64 : les valeurs à 0xFFFFFFFF sont dans le champ en plus 0x0001, dans cet ordre.
      for (let e = extraAt; e + 4 <= extraAt + extraLength;) {
        const id = u16(directory, e);
        const length = u16(directory, e + 2);
        if (id === 1) {
          let field = e + 4;
          const next = () => {
            if (field + 8 > e + 4 + length) throw new ZipError('notZip');
            field += 8;
            return u64(directory, field - 8);
          };
          if (unpacked === 0xffffffff) unpacked = next();
          if (packed === 0xffffffff) packed = next();
          if (local === 0xffffffff) local = next();
        }
        e += 4 + length;
      }
      const path = entryPath(directory.subarray(nameAt, nameAt + nameLength));
      if (unsafe(path)) throw new ZipError('unsafePath');
      if (path.endsWith('/') || hidden(path) || !isImageName(path) || seen.has(path)) continue;
      seen.add(path);
      // Une entrée rangée sans compression occupe sa taille dans l'archive, quoi qu'elle annonce.
      const announced = Math.max(unpacked, method === 0 ? packed : 0);
      if (announced > ZIP_LIMITS.image || packed > ZIP_LIMITS.image) {
        listing.tooLarge++;
        continue;
      }
      listing.images.push({
        path,
        size: announced,
        packed,
        offset: local,
        method,
        encrypted: (flags & 1) !== 0,
      });
    }
    return listing;
  } catch (error) {
    throw error instanceof ZipError ? error : new ZipError('notZip');
  }
}

/** Octets lus d'un coup pour l'en-tête d'une entrée, son nom et ses champs en plus. */
const HEADER_GUESS = 30 + 512;

/**
 * Lit et décompresse une image de la liste. Lève une erreur si elle ne se lit pas (chiffrée,
 * méthode inconnue, données abîmées) : l'appelant la compte illisible et passe à la suivante.
 */
export async function readZipImage(source: ByteSource, image: ZipImage): Promise<Uint8Array> {
  if (image.encrypted || (image.method !== 0 && image.method !== 8)) throw new ZipError('notZip');
  if (image.size > ZIP_LIMITS.image || image.packed > ZIP_LIMITS.image)
    throw new ZipError('tooLarge');
  // En-tête et données en une lecture le plus souvent ; une seconde si l'en-tête est plus long.
  let chunk = await source.read(image.offset, image.offset + HEADER_GUESS + image.packed);
  if (chunk.length < 30 || u32(chunk, 0) !== LOCAL) throw new ZipError('notZip');
  const dataAt = 30 + u16(chunk, 26) + u16(chunk, 28);
  if (dataAt + image.packed > chunk.length) {
    const start = image.offset + dataAt;
    chunk = await source.read(start, start + image.packed);
    if (chunk.length < image.packed) throw new ZipError('notZip');
    chunk = chunk.subarray(0, image.packed);
  } else chunk = chunk.subarray(dataAt, dataAt + image.packed);
  if (image.method === 0) return chunk;
  // Tampon de la taille annoncée : ce qui déborderait n'est pas écrit.
  return inflateSync(chunk, { out: new Uint8Array(image.size) });
}
