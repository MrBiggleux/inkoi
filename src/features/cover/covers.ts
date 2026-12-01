import type { CSSProperties } from 'react';
import { COVER_COLORS, COVER_GRADIENTS } from '@/features/theme/contentColors';
import type { Messages, Translate } from '@/i18n';
import { isAttachmentId } from '@/lib/attachmentId';
import { safeColor } from '@/lib/color';
import type { CoverHeight, PageCover } from '@/lib/types';
import { useAttachmentUrl } from '@/lib/useAttachmentUrl';

/** Dégradés et couleurs de couverture : features/theme/contentColors.ts. */
export const GRADIENTS = COVER_GRADIENTS;
export { COVER_COLORS };

type GradientId = keyof Messages['cover']['gradientNames'];

/**
 * Nom affiché d'un dégradé, traduit à partir de son identifiant enregistré ; un dégradé sans
 * traduction (ajouté depuis) garde le nom de `COVER_GRADIENTS`.
 */
export function gradientName(t: Translate, gradient: { id: string; name: string }): string {
  const key = `cover.gradientNames.${gradient.id as GradientId}` as const;
  // Une clé inconnue est rendue telle quelle par `t` : on retombe alors sur le nom d'origine.
  const name = t(key);
  return name === key ? gradient.name : name;
}

/** Adresse d'image acceptée : web sécurisé ou image intégrée. */
export const isSafeImage = (url: string) =>
  /^https:\/\//i.test(url) || /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(url);

/**
 * Style CSS d'une couverture ; une valeur inconnue ou douteuse donne un fond neutre.
 * `image` : adresse de l'image déjà résolue par le moteur (pièce jointe d'une ligne de base,
 * ADR 0021), `null` tant qu'elle ne l'est pas ; sans elle, `cover.value`, qui doit être sûre.
 */
export function coverStyle(cover: PageCover, image?: string | null): CSSProperties {
  if (cover.type === 'image') {
    const url = image !== undefined ? image : isSafeImage(cover.value) ? cover.value : null;
    if (url)
      return {
        backgroundImage: `url(${JSON.stringify(url)})`,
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
  return { background: 'var(--bg-elev-2)' };
}

/**
 * Adresse de l'image d'une couverture de page rangée en pièce jointe (image venue du contenu par
 * « Mettre en couverture ») : `null` tant que le moteur ne l'a pas donnée. `undefined` pour toute
 * autre couverture, dont `coverStyle` lit alors la valeur elle-même (`https:`, `data:`).
 */
export function useCoverImage(cover: PageCover | null | undefined): string | null | undefined {
  const attachment =
    cover?.type === 'image' && isAttachmentId(cover.value) ? cover.value : undefined;
  const url = useAttachmentUrl(attachment);
  return attachment ? url : undefined;
}

/** Couverture tirée au hasard, comme le bouton « Ajouter une couverture » de Notion. */
export function randomCover(): PageCover {
  return { type: 'gradient', value: GRADIENTS[Math.floor(Math.random() * GRADIENTS.length)].id };
}

/** Hauteurs proposées, de la plus basse à la plus haute. */
export const COVER_HEIGHTS: readonly CoverHeight[] = ['small', 'medium', 'large'];

/** Hauteur d'une couverture ; une valeur inconnue (version plus récente) vaut `medium`. */
export const coverHeight = (cover: PageCover): CoverHeight =>
  COVER_HEIGHTS.includes(cover.height as CoverHeight) ? (cover.height as CoverHeight) : 'medium';
