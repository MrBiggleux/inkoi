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

/** Image prête à être insérée : adresse `data:` et proportions (hauteur / largeur). */
export interface PreparedImage {
  src: string;
  ratio: number | null;
}

/**
 * Image insérée dans un document : réduite à 1800 px de large. Les photos passent en JPEG,
 * les captures et logos en PNG (transparence gardée) ; GIF animés et SVG restent intacts.
 * JPEG et PNG sont aussi les formats acceptés par les exports Word et PDF.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  const ratio = bitmap ? bitmap.height / bitmap.width : null;
  if (!bitmap || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    bitmap?.close();
    return { src: await fileToDataUrl(file), ratio };
  }
  const scale = Math.min(1, 1800 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const src =
    file.type === 'image/jpeg'
      ? canvas.toDataURL('image/jpeg', 0.85)
      : canvas.toDataURL('image/png');
  return { src, ratio };
}
