/**
 * Onglets des pages ouvertes (#292) : règles pures, sans React ni store.
 *
 * Un onglet par page (rouvrir une page déjà ouverte active son onglet). Les onglets épinglés
 * restent en tête et ne sont jamais remplacés : naviguer depuis l'un d'eux ouvre un nouvel onglet.
 */

export interface Tab {
  pageId: string;
  pinned?: boolean;
}

/** Nombre d'onglets épinglés (toujours les premiers). */
export const pinnedCount = (tabs: Tab[]) => tabs.filter((t) => t.pinned).length;

const indexOf = (tabs: Tab[], pageId: string | null) =>
  pageId ? tabs.findIndex((t) => t.pageId === pageId) : -1;

/**
 * Onglets après l'ouverture de `to` depuis l'onglet de `from` : l'onglet existant est gardé,
 * sinon la page remplace celle de l'onglet courant (comme un lien dans un navigateur), ou
 * s'ouvre dans un nouvel onglet à sa droite (`newTab`, onglet courant épinglé ou absent).
 */
export function navigate(tabs: Tab[], from: string | null, to: string, newTab = false): Tab[] {
  if (indexOf(tabs, to) >= 0) return tabs;
  const current = indexOf(tabs, from);
  if (!newTab && current >= 0 && !tabs[current].pinned) {
    return tabs.map((t, i) => (i === current ? { pageId: to } : t));
  }
  const at = Math.max(current >= 0 ? current + 1 : tabs.length, pinnedCount(tabs));
  return [...tabs.slice(0, at), { pageId: to }, ...tabs.slice(at)];
}

/** Page à afficher quand l'onglet `pageId` se ferme : sa voisine de droite, sinon de gauche. */
export function neighbour(tabs: Tab[], pageId: string): string | null {
  const i = indexOf(tabs, pageId);
  if (i < 0) return null;
  return tabs[i + 1]?.pageId ?? tabs[i - 1]?.pageId ?? null;
}

export const closeTab = (tabs: Tab[], pageId: string) => tabs.filter((t) => t.pageId !== pageId);

/** Ferme tous les onglets sauf `pageId` et les épinglés. */
export const closeOthers = (tabs: Tab[], pageId: string) =>
  tabs.filter((t) => t.pinned || t.pageId === pageId);

/** Ferme les onglets à droite de `pageId` (sauf épinglés). */
export function closeRight(tabs: Tab[], pageId: string): Tab[] {
  const i = indexOf(tabs, pageId);
  return i < 0 ? tabs : tabs.filter((t, j) => j <= i || t.pinned);
}

/**
 * Déplace un onglet à la place `to`, sans quitter son groupe (épinglés en tête, puis les
 * autres).
 */
export function moveTab(tabs: Tab[], pageId: string, to: number): Tab[] {
  const from = indexOf(tabs, pageId);
  if (from < 0) return tabs;
  const pinned = pinnedCount(tabs);
  const [min, max] = tabs[from].pinned ? [0, pinned - 1] : [pinned, tabs.length - 1];
  const target = Math.min(Math.max(to, min), max);
  if (target === from) return tabs;
  const next = [...tabs];
  const [tab] = next.splice(from, 1);
  next.splice(target, 0, tab);
  return next;
}

/** Épingle (à la fin des épinglés) ou détache (en tête des autres) un onglet. */
export function togglePin(tabs: Tab[], pageId: string): Tab[] {
  const tab = tabs.find((t) => t.pageId === pageId);
  if (!tab) return tabs;
  const rest = tabs.filter((t) => t !== tab);
  const changed = tab.pinned ? { pageId } : { pageId, pinned: true };
  const at = pinnedCount(rest);
  return [...rest.slice(0, at), changed, ...rest.slice(at)];
}

/** Retire les onglets des pages disparues (supprimées, mises à la corbeille). */
export function prune(tabs: Tab[], exists: (pageId: string) => boolean): Tab[] {
  const kept = tabs.filter((t) => exists(t.pageId));
  return kept.length === tabs.length ? tabs : kept;
}

/** Page de l'onglet voisin (`step` : 1 suivant, -1 précédent), en boucle. */
export function cycle(tabs: Tab[], pageId: string | null, step: 1 | -1): string | null {
  if (!tabs.length) return null;
  const i = indexOf(tabs, pageId);
  const next = i < 0 ? 0 : (i + step + tabs.length) % tabs.length;
  return tabs[next].pageId;
}

/** Lecture tolérante des onglets enregistrés (réglage `ui.tabs`). */
export function readTabs(value: unknown): Tab[] {
  const list = (value as { tabs?: unknown } | null)?.tabs;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const item of list) {
    const pageId = (item as Tab | null)?.pageId;
    if (typeof pageId !== 'string' || seen.has(pageId)) continue;
    seen.add(pageId);
    tabs.push((item as Tab).pinned ? { pageId, pinned: true } : { pageId });
  }
  // Épinglés en tête, même si le réglage a été modifié à la main.
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
}
