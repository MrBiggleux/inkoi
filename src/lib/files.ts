import { backend } from './backend';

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

/** Image prête à être enregistrée en pièce jointe : le fichier, et ses proportions (hauteur / largeur). */
export interface PreparedImage {
  file: File;
  ratio: number | null;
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
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  // Sans décodeur (format inconnu ici, vieux navigateur) : l'image est gardée telle quelle.
  const bitmap = await Promise.resolve()
    .then(() => createImageBitmap(file))
    .catch(() => null);
  const ratio = bitmap && bitmap.width ? bitmap.height / bitmap.width : null;
  const asIs = file.type === 'image/gif' || file.type === 'image/svg+xml';
  const portable = IMAGE_EXTENSIONS[file.type] !== undefined;
  if (!bitmap || asIs || (portable && file.size <= IMAGE_KEEP_LIMIT)) {
    bitmap?.close();
    return { file: sameFile(file), ratio };
  }
  const scale = Math.min(1, REDUCED_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Une photo (JPEG, ou un format d'appareil photo) reste en JPEG ; le reste en PNG.
  const type =
    file.type === 'image/png' ||
    file.type === 'image/webp' ||
    file.type === 'image/bmp' ||
    file.type === 'image/avif'
      ? 'image/png'
      : 'image/jpeg';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  // Canevas refusé par le navigateur (image trop grande) : le fichier d'origine plutôt que rien.
  if (!blob) return { file: sameFile(file), ratio };
  return { file: new File([blob], imageFileName(file.name, type), { type }), ratio };
}

/**
 * Fichier d'une adresse `data:`, décodée ici plutôt que lue par `fetch` : dans l'application, la
 * politique de sécurité du contenu (`connect-src`) ne liste pas `data:`.
 */
export function dataUrlBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const head = dataUrl.slice('data:'.length, comma);
  const body = dataUrl.slice(comma + 1);
  const type = head.split(';')[0] || 'application/octet-stream';
  if (!/;base64$/i.test(head)) return new Blob([decodeURIComponent(body)], { type });
  return new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type });
}
