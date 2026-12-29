import type { useT } from '@/i18n';
import type { BuiltinType } from './model';
import { stampText, STICKER_IDS, WASHI, type StickerId, type WashiId } from './motifs';

/**
 * Nom d'un motif intégré, tel que le lit un lecteur d'écran : « Étoile », « Rayures », le texte
 * d'un tampon (sa date, pour une date). Vide pour un motif que cette version ne connaît pas.
 */
export function decorName(t: ReturnType<typeof useT>, type: BuiltinType, motif: string): string {
  if (type === 'sticker')
    return STICKER_IDS.includes(motif as StickerId)
      ? t(`decor.stickers.${motif as StickerId}`)
      : '';
  if (type === 'washi')
    return WASHI.includes(motif as WashiId) ? t(`decor.washi.${motif as WashiId}`) : '';
  return stampText(motif);
}
