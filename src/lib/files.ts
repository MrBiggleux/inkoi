import { backend } from './backend';
import { stripImageMetadata } from './imageMetadata';

/**
 * Enregistre un fichier : boîte de dialogue native dans l'app Tauri,
 * téléchargement dans le navigateur. Renvoie `false` si l'utilisateur annule.
 */
export const saveFile = (filename: string, data: Blob): Promise<boolean> =>
  backend.saveFile(filename, data);

/** Ouvre un fichier texte choisi par l'utilisateur (import CSV, Markdown, thème…). */
export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { name: file.name, text: await file.text() } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Ouvre un fichier choisi par l'utilisateur, tel quel (pack d'apparence…). */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Fichiers choisis par l'utilisateur (plusieurs à la fois) ; liste vide s'il annule. */
export function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Ouvre une image choisie par l'utilisateur (couverture…). */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/**
 * Réduit une image et la convertit en `data:` JPEG : elle est alors stockée avec la page
 * (hors ligne, sans fichier séparé) pour quelques centaines de Ko.
 */
export async function imageToDataUrl(file: Blob, maxWidth = 1800, quality = 0.85): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', quality);
}

/** Lit un fichier tel quel en adresse `data:`. */
export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Image gardée dans le contenu d'une page : son adresse `data:`, et ses proportions. */
export interface InlineImage {
  src: string;
  ratio: number | null;
  /** Gardée telle quelle avec ses métadonnées, faute de savoir les retirer : à dire. */
  metadataKept: boolean;
}

/**
 * Image gardée dans le contenu de sa page plutôt qu'en pièce jointe : celle d'une entrée du
 * journal, scellée avec l'entrée (ADR 0020 §2, ADR 0012). Préparée comme toute image d'avant
 * l'ADR 0020 : redessinée à 1 800 px de large au plus, en JPEG pour une photo, en PNG sinon
 * (transparence gardée) ; GIF, SVG et image que cet appareil ne décode pas restent tels quels.
 * Redessinée, elle ne porte plus aucune métadonnée.
 */
export async function inlineImage(file: Blob): Promise<InlineImage> {
  const bitmap = await Promise.resolve()
    .then(() => createImageBitmap(file))
    .catch(() => null);
  const ratio = bitmap && bitmap.width ? bitmap.height / bitmap.width : null;
  if (!bitmap || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    bitmap?.close();
    const cleaned = await withoutMetadata(file);
    return { src: await fileToDataUrl(cleaned.file), ratio, metadataKept: cleaned.kept };
  }
  const scale = Math.min(1, REDUCED_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const src =
    file.type === 'image/jpeg'
      ? canvas.toDataURL('image/jpeg', 0.85)
      : canvas.toDataURL('image/png');
  return { src, ratio, metadataKept: false };
}

/** Image prête à être enregistrée en pièce jointe : le fichier, et ses proportions (hauteur / largeur). */
export interface PreparedImage {
  file: File;
  ratio: number | null;
  /**
   * Le fichier est gardé tel quel **avec ses métadonnées** : on ne sait pas les retirer de ce
   * format sans risque (AVIF, SVG d'un éditeur de dessin, fichier abîmé…). À dire à l'utilisateur.
   */
  metadataKept: boolean;
}

/**
 * Poids au-delà duquel une image ajoutée à la main est réduite (ADR 0020, décision 2) : en
 * dessous, le fichier d'origine est gardé tel quel.
 */
export const IMAGE_KEEP_LIMIT = 5 * 1024 * 1024;
/** Largeur d'une image réduite, en pixels. */
const REDUCED_WIDTH = 1800;

/** Extension d'un type d'image que toutes les plateformes affichent et que le cœur sert. */
const IMAGE_EXTENSIONS: Record<string, string | undefined> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

/** Sort d'une image qui devient une pièce jointe. */
export interface ImageRule {
  /** Type de l'image réduite à 1 800 px de large ; `null` : le fichier d'origine est gardé. */
  reduce: 'image/jpeg' | 'image/png' | null;
  /** Extension que la règle impose ; `null` : celle du nom du fichier. */
  extension: string | null;
}

/**
 * La règle elle-même (ADR 0020 §2), sans rien lire de l'image : son type, son poids, et si
 * l'appareil sait la décoder. Les importeurs du cœur appliquent la même
 * (`import::images::image_rule`) ; les deux sont tenus d'accord par la suite de cas partagée
 * `crates/inkoi-core/tests/fixtures/image_rule_cases.json`.
 */
export function imageRule(type: string, size: number, decodable: boolean): ImageRule {
  const kind = type.toLowerCase();
  const own = IMAGE_EXTENSIONS[kind] ?? null;
  const asIs = kind === 'image/gif' || kind === 'image/svg+xml';
  if (!decodable || asIs || (own !== null && size <= IMAGE_KEEP_LIMIT))
    return { reduce: null, extension: own };
  // Une photo (JPEG, ou un format d'appareil photo) reste en JPEG ; le reste en PNG.
  const reduce =
    kind === 'image/png' || kind === 'image/webp' || kind === 'image/bmp' || kind === 'image/avif'
      ? 'image/png'
      : 'image/jpeg';
  return { reduce, extension: IMAGE_EXTENSIONS[reduce]! };
}

/**
 * Nom du fichier à enregistrer : l'extension vient du type, pas du nom d'origine. C'est elle que
 * garde l'identifiant de la pièce jointe (`uuid.ext`), et sur elle que se lit le type de l'image
 * à l'affichage ; une image collée s'appelle souvent « image » ou « blob ».
 */
function imageFileName(name: string, type: string): string {
  const extension = IMAGE_EXTENSIONS[type];
  const base = name.replace(/\.[^.]*$/, '') || 'image';
  return extension ? `${base}.${extension}` : name || 'image';
}

const sameFile = (file: File, type = file.type) => {
  const name = imageFileName(file.name, type);
  return name === file.name && type === file.type ? file : new File([file], name, { type });
};

/** Octets d'un fichier (`Blob.arrayBuffer`, ou `FileReader` là où il manque). */
const readBytes = (file: Blob): Promise<Uint8Array> =>
  typeof file.arrayBuffer === 'function'
    ? file.arrayBuffer().then((buffer) => new Uint8Array(buffer))
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
      });

/**
 * Le fichier sans ses métadonnées (position GPS, appareil, auteur, dates : `imageMetadata.ts`),
 * image intacte. Un fichier qu'on ne sait pas nettoyer sans risque, ou qui ne se lit pas, reste
 * tel quel (`kept`) : mieux vaut une image avec ses métadonnées que pas d'image, mais c'est dit.
 */
async function withoutMetadata<T extends Blob>(
  file: T,
): Promise<{ file: T | Blob; kept: boolean }> {
  const bytes = await readBytes(file).catch(() => null);
  const cleaned = bytes && stripImageMetadata(bytes);
  if (!bytes || !cleaned) return { file, kept: true };
  if (cleaned === bytes || cleaned.length === bytes.length) return { file, kept: false };
  return { file: new Blob([cleaned as Uint8Array<ArrayBuffer>], { type: file.type }), kept: false };
}

/** Fichier gardé tel quel en pièce jointe : son nom et son type réglés, ses métadonnées retirées. */
async function keptFile(file: File): Promise<{ file: File; metadataKept: boolean }> {
  const named = sameFile(file);
  const cleaned = await withoutMetadata(named);
  return {
    file:
      cleaned.file === named ? named : new File([cleaned.file], named.name, { type: named.type }),
    metadataKept: cleaned.kept,
  };
}

/**
 * Image ajoutée à la main dans un document (commande « / », collage, glisser-déposer), prête à
 * devenir une pièce jointe (ADR 0020 §2) :
 *
 * - GIF et SVG : tels quels (animation, dessin vectoriel) ;
 * - jusqu'à 5 Mio : le fichier d'origine, sans le recompresser ;
 * - au-delà : réduite à 1 800 px de large, en JPEG pour une photo, en PNG sinon (transparence
 *   gardée) ;
 * - un format que tous les appareils ne lisent pas (HEIC, TIFF…), s'il se décode ici : converti
 *   de la même façon, quel que soit son poids ;
 * - une image qui ne se décode pas ici est gardée telle quelle, sans proportions.
 *
 * Le fichier gardé n'a plus ses métadonnées (position GPS, appareil, auteur, dates, légende) :
 * `stripImageMetadata` les retire sans recompresser l'image, en gardant l'orientation et le profil
 * de couleur. Une image réduite, redessinée, n'en porte plus aucune.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  // Sans décodeur (format inconnu ici, vieux navigateur) : l'image est gardée telle quelle.
  const bitmap = await Promise.resolve()
    .then(() => createImageBitmap(file))
    .catch(() => null);
  const ratio = bitmap && bitmap.width ? bitmap.height / bitmap.width : null;
  const { reduce: type } = imageRule(file.type, file.size, bitmap !== null);
  if (!bitmap || !type) {
    bitmap?.close();
    return { ...(await keptFile(file)), ratio };
  }
  const scale = Math.min(1, REDUCED_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  // Canevas refusé par le navigateur (image trop grande) : le fichier d'origine plutôt que rien.
  if (!blob) return { ...(await keptFile(file)), ratio };
  return {
    file: new File([blob], imageFileName(file.name, type), { type }),
    ratio,
    metadataKept: false,
  };
}

/**
 * Octets d'un texte encodé en pourcents, lu comme le fait un navigateur : un « % » qui n'ouvre pas
 * deux chiffres hexadécimaux reste un « % » (`width='100%'` dans un SVG écrit en clair), là où
 * `decodeURIComponent` refuse tout le texte.
 */
function percentDecode(text: string): Uint8Array<ArrayBuffer> {
  const source = new TextEncoder().encode(text);
  const bytes = new Uint8Array(source.length);
  const hex = (code: number) =>
    code >= 0x30 && code <= 0x39
      ? code - 0x30
      : (code | 0x20) >= 0x61 && (code | 0x20) <= 0x66
        ? (code | 0x20) - 0x57
        : -1;
  let length = 0;
  for (let i = 0; i < source.length; i++) {
    const high = source[i] === 0x25 && i + 2 < source.length ? hex(source[i + 1]) : -1;
    const low = high >= 0 ? hex(source[i + 2]) : -1;
    if (low >= 0) {
      bytes[length++] = high * 16 + low;
      i += 2;
    } else bytes[length++] = source[i];
  }
  return bytes.slice(0, length);
}

/**
 * Fichier d'une adresse `data:`, décodée ici plutôt que lue par `fetch` : dans l'application, la
 * politique de sécurité du contenu (`connect-src`) ne liste pas `data:`.
 *
 * Mêmes règles que le navigateur qui l'affiche : le corps est d'abord décodé des pourcents (un
 * base64 peut porter `%3D` pour « = »), puis du base64 s'il est annoncé, espaces et remplissage
 * manquant admis. Échoue si le base64 n'en est pas.
 */
export function dataUrlBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  if (!/^data:/i.test(dataUrl) || comma < 0) throw new Error('data:');
  const head = dataUrl.slice('data:'.length, comma);
  const type = head.split(';')[0].trim() || 'text/plain';
  const body = percentDecode(dataUrl.slice(comma + 1));
  if (!/;\s*base64\s*$/i.test(head)) return new Blob([body], { type });
  let text = '';
  for (let i = 0; i < body.length; i += 0x8000)
    text += String.fromCharCode(...body.subarray(i, i + 0x8000));
  return new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type });
}
