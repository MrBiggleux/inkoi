import { t, type Messages } from '@/i18n';

type ColorKey = keyof Messages['editor']['colors']['names'];

/** Nom traduit d'une teinte d'encadré ou de fond (`CALLOUT_TONES`). */
export const toneLabel = (tone: ColorKey) => t(`editor.colors.names.${tone}`);

/** Clés des couleurs du texte (`TEXT_COLORS`, nommées en français dans `contentColors.ts`). */
const TEXT_COLOR_KEYS: Record<string, ColorKey> = {
  Gris: 'gray',
  Brun: 'brown',
  Orange: 'orange',
  Jaune: 'yellow',
  Vert: 'green',
  Bleu: 'blue',
  Violet: 'purple',
  Rose: 'pink',
  Rouge: 'red',
};

/** Nom traduit d'une couleur de `TEXT_COLORS` ; une couleur inconnue garde son nom. */
export function textColorLabel(name: string): string {
  const key = TEXT_COLOR_KEYS[name];
  return key ? t(`editor.colors.names.${key}`) : name;
}
