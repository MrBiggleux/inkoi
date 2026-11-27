/**
 * Commandes « / » récentes (#21) : les dernières utilisées remontent, comme dans Notion. Liste
 * gardée sur l'appareil (stockage local), jamais synchronisée ; une erreur de stockage
 * (navigation privée, quota) laisse simplement le menu dans son ordre habituel.
 */
const KEY = 'notylus.slash.recents';
/** Nombre de commandes gardées, et montrées en tête du menu vide. */
export const MAX_RECENTS = 5;

/** Identifiants des commandes récentes, la plus récente en premier. */
export function recentSlashIds(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value)
      ? value.filter((v) => typeof v === 'string').slice(0, MAX_RECENTS)
      : [];
  } catch {
    return [];
  }
}

/** Note l'usage d'une commande. */
export function recordSlashUse(id: string): void {
  try {
    const next = [id, ...recentSlashIds().filter((r) => r !== id)].slice(0, MAX_RECENTS);
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Stockage indisponible : rien à retenir.
  }
}

interface Ranked {
  key: string;
  group?: string;
}

/**
 * Ordre du menu avec les commandes récentes. Sans saisie : un groupe « Récents » en tête (copies
 * des commandes, `recentGroup`), puis le menu habituel. Avec une saisie : mêmes résultats, les
 * récents d'abord, dans l'ordre de leur usage.
 */
export function withRecents<T extends Ranked>(
  items: T[],
  query: string,
  recents: string[],
  recentGroup: string,
): T[] {
  if (!recents.length) return items;
  const byKey = new Map(items.map((item) => [item.key, item]));
  const recent = recents.map((id) => byKey.get(id)).filter((item): item is T => !!item);
  if (!recent.length) return items;
  if (!query.trim())
    // Copies : leur clé diffère de l'original (clés React uniques dans la liste).
    return [
      ...recent.map((item) => ({ ...item, key: `recent:${item.key}`, group: recentGroup })),
      ...items,
    ];
  const rank = new Map(recents.map((id, i) => [id, i]));
  return [...items].sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity));
}
