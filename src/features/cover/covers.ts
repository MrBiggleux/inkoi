import type { CSSProperties } from 'react';
import { safeColor } from '@/lib/color';
import type { PageCover } from '@/lib/types';

/** Dégradés intégrés : pas de fichier à télécharger, rendu net à toutes les tailles. */
export const GRADIENTS: { id: string; name: string; css: string }[] = [
  {
    id: 'aurore',
    name: 'Aurore',
    css: 'linear-gradient(120deg, #7c5cff 0%, #c86dd7 45%, #ffb199 100%)',
  },
  {
    id: 'lagon',
    name: 'Lagon',
    css: 'linear-gradient(135deg, #0f9b8e 0%, #3ec6c0 50%, #a8eddf 100%)',
  },
  {
    id: 'crepuscule',
    name: 'Crépuscule',
    css: 'linear-gradient(160deg, #1f1c2c 0%, #5b3a8e 55%, #e96a8d 100%)',
  },
  { id: 'menthe', name: 'Menthe', css: 'linear-gradient(120deg, #d4fc79 0%, #96e6a1 100%)' },
  { id: 'lavande', name: 'Lavande', css: 'linear-gradient(135deg, #e0c3fc 0%, #8ec5fc 100%)' },
  { id: 'corail', name: 'Corail', css: 'linear-gradient(120deg, #ff7e5f 0%, #feb47b 100%)' },
  {
    id: 'ocean',
    name: 'Océan',
    css: 'linear-gradient(160deg, #0b1d3a 0%, #1c4e80 50%, #3a8dde 100%)',
  },
  {
    id: 'sable',
    name: 'Sable',
    css: 'linear-gradient(120deg, #f6e7cb 0%, #e3c193 60%, #c79a6b 100%)',
  },
  {
    id: 'foret',
    name: 'Forêt',
    css: 'linear-gradient(150deg, #0b3d2e 0%, #1e6b4f 50%, #7fb77e 100%)',
  },
  { id: 'peche', name: 'Pêche', css: 'linear-gradient(120deg, #ffecd2 0%, #fcb69f 100%)' },
  {
    id: 'nebuleuse',
    name: 'Nébuleuse',
    css: 'radial-gradient(circle at 20% 30%, rgba(255, 107, 203, 0.55), transparent 45%), radial-gradient(circle at 75% 60%, rgba(84, 148, 255, 0.6), transparent 50%), linear-gradient(135deg, #12101f, #2a2350)',
  },
  {
    id: 'pastel',
    name: 'Pastel',
    css: 'radial-gradient(circle at 15% 20%, #ffd6e8, transparent 40%), radial-gradient(circle at 85% 30%, #c8f2ff, transparent 45%), radial-gradient(circle at 50% 90%, #fff3c4, transparent 50%), #f4ecff',
  },
  {
    id: 'ardoise',
    name: 'Ardoise',
    css: 'radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px) 0 0 / 14px 14px, linear-gradient(135deg, #2b3240, #3d4656)',
  },
  {
    id: 'papier',
    name: 'Papier',
    css: 'repeating-linear-gradient(0deg, rgba(120, 100, 70, 0.08) 0 1px, transparent 1px 26px), linear-gradient(180deg, #fbf6ea, #f1e7d0)',
  },
];

export const COVER_COLORS = [
  '#7c5cff',
  '#2f80ed',
  '#16a3b8',
  '#21a366',
  '#e4a853',
  '#eb5757',
  '#d6409f',
  '#1f2330',
  '#e9e4da',
  '#d9dee7',
];

/** Adresse d'image acceptée : web sécurisé ou image intégrée. */
export const isSafeImage = (url: string) =>
  /^https:\/\//i.test(url) || /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(url);

/** Style CSS d'une couverture ; une valeur inconnue ou douteuse donne un fond neutre. */
export function coverStyle(cover: PageCover): CSSProperties {
  if (cover.type === 'image' && isSafeImage(cover.value)) {
    return {
      backgroundImage: `url(${JSON.stringify(cover.value)})`,
      backgroundSize: 'cover',
      backgroundPosition: `center ${cover.y ?? 50}%`,
    };
  }
  if (cover.type === 'gradient') {
    const gradient = GRADIENTS.find((g) => g.id === cover.value);
    if (gradient) return { background: gradient.css };
  }
  if (cover.type === 'color') {
    const color = safeColor(cover.value);
    if (color) return { background: color };
  }
  return { background: 'var(--color-surface-alt)' };
}

/** Couverture tirée au hasard, comme le bouton « Ajouter une couverture » de Notion. */
export function randomCover(): PageCover {
  return { type: 'gradient', value: GRADIENTS[Math.floor(Math.random() * GRADIENTS.length)].id };
}
