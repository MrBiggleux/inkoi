import { providerInfo, type ModelTier } from '@bestiaire/ai';
import type { Translate } from '@/i18n';
import type { AiService } from './types';

/**
 * Nom affiché d'un fournisseur : sa marque, tirée du catalogue du kit (Claude, OpenAI…), ou,
 * pour le modèle local et le point d'accès compatible, qui n'en ont pas, le texte traduit.
 *
 * Astuce React : passer `t` (de `useT()`) plutôt que d'appeler `t` global garde le composant
 * abonné à la langue : il se redessine quand elle change.
 */
export function providerName(provider: AiService, t: Translate): string {
  const brand = providerInfo(provider).brand;
  if (brand) return brand;
  return provider === 'local'
    ? t('settings.ai.providers.local')
    : t('settings.ai.providers.compatible');
}

/** Gamme d'un modèle du catalogue, traduite. */
export const tierName = (tier: ModelTier, t: Translate): string => t(`settings.ai.tiers.${tier}`);
