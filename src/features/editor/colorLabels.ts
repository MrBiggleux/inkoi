import { t, type Messages } from '@/i18n';

type ColorKey = keyof Messages['editor']['colors']['names'];

/** Identifiant stable d'une couleur du texte (`TEXT_COLORS` de `contentColors.ts`). */
export type TextColorId = ColorKey;

/** Nom traduit d'une teinte d'encadré ou de fond (`CALLOUT_TONES`). */
export const toneLabel = (tone: ColorKey) => t(`editor.colors.names.${tone}`);

/**
 * Nom traduit d'une couleur de `TEXT_COLORS`, par son identifiant : le nom visible ne sert
 * jamais de clé (il change avec la langue).
 */
export const textColorLabel = (id: TextColorId) => t(`editor.colors.names.${id}`);
