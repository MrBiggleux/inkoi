import { create } from 'zustand';
import { sanitizeSvg } from '@/features/decor/sanitizeSvg';
import { backend } from '@/lib/backend';

/** Réglage : icônes importées par l'utilisateur (images `data:`), réutilisables sur toutes les pages. */
const KEY = 'ui.icons';
/** Côté de l'image d'une icône (pixels) : nette jusqu'à la taille de l'en-tête, en écran dense. */
const ICON_SIDE = 128;
/** Nombre d'icônes gardées ; les plus anciennes partent. */
export const MAX_ICONS = 60;
/** Taille d'un fichier accepté avant réduction. */
const MAX_FILE = 5 * 1024 * 1024;

export class IconTooLarge extends Error {}

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('icon'));
    reader.readAsDataURL(blob);
  });

/**
 * Image choisie → icône (#290) : un SVG est assaini (jamais exécuté), une autre image est
 * réduite à 128 px de côté, centrée sur fond transparent (PNG).
 */
export async function iconFromFile(file: File): Promise<string> {
  if (file.size > MAX_FILE) throw new IconTooLarge();
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
    return blobToDataUrl(new Blob([sanitizeSvg(await file.text())], { type: 'image/svg+xml' }));
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, ICON_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.max(width, height);
  canvas
    .getContext('2d')!
    .drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  bitmap.close();
  return canvas.toDataURL('image/png');
}

interface CustomIcons {
  icons: string[];
  loaded: boolean;
  load: () => Promise<void>;
  add: (icon: string) => Promise<void>;
  remove: (icon: string) => Promise<void>;
}

/** Bibliothèque des icônes personnelles (réglage du moteur : synchronisée avec l'archive). */
export const useCustomIcons = create<CustomIcons>((set, get) => {
  const save = async (icons: string[]) => {
    set({ icons });
    await backend.setSetting(KEY, icons);
  };
  return {
    icons: [],
    loaded: false,
    async load() {
      const icons = await backend.getSetting<string[]>(KEY).catch(() => null);
      set({
        icons: Array.isArray(icons) ? icons.filter((i) => typeof i === 'string') : [],
        loaded: true,
      });
    },
    add: (icon) => save([icon, ...get().icons.filter((i) => i !== icon)].slice(0, MAX_ICONS)),
    remove: (icon) => save(get().icons.filter((i) => i !== icon)),
  };
});
