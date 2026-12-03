import { readGradient } from './gradients';

/**
 * Dernières couleurs libres et derniers dégradés personnalisés choisis dans une page, reproposés par
 * le sélecteur. Gardés sur l'appareil (stockage local), jamais synchronisés, comme les commandes « / »
 * récentes ; une erreur de stockage laisse simplement la liste vide.
 */
const KEYS = { color: 'notylus.colors.recents', gradient: 'notylus.gradients.recents' } as const;
export const MAX_RECENT_COLORS = 6;

type Kind = keyof typeof KEYS;
const VALID: Record<Kind, (value: unknown) => boolean> = {
  color: (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value),
  gradient: (value) => readGradient(value) !== null,
};

/** Couleurs (`#rrggbb`) ou dégradés récents, le dernier utilisé en premier. */
export function recentColors(kind: Kind): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEYS[kind]) ?? '[]');
    return Array.isArray(value) ? value.filter(VALID[kind]).slice(0, MAX_RECENT_COLORS) : [];
  } catch {
    return [];
  }
}

/** Note l'usage d'une couleur ou d'un dégradé ; une valeur invalide est ignorée. */
export function recordColor(kind: Kind, value: string): void {
  if (!VALID[kind](value)) return;
  try {
    const next = [value, ...recentColors(kind).filter((v) => v !== value)];
    localStorage.setItem(KEYS[kind], JSON.stringify(next.slice(0, MAX_RECENT_COLORS)));
  } catch {
    // Stockage indisponible : rien à retenir.
  }
}
