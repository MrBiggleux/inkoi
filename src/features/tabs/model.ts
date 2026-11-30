/**
 * Onglets des pages ouvertes (#292) : règles pures, sans React ni store.
 *
 * Un onglet par page, ou par ligne de base ouverte en pleine page (ADR 0021 §4) : rouvrir ce qui
 * est déjà ouvert active son onglet. Les onglets épinglés restent en tête et ne sont jamais
 * remplacés : naviguer depuis l'un d'eux ouvre un nouvel onglet.
 */

/**
 * Ce qu'un onglet affiche (ADR 0021 §1) : une page, ou une ligne de base par le couple base et
 * ligne. `rowId` n'est unique que dans sa base.
 */
export interface Target {
  pageId: string;
  rowId?: string | null;
}

export interface Tab {
  pageId: string;
  /** Ligne de la base `pageId` ouverte en pleine page ; absent : la page elle-même. */
  rowId?: string;
  /**
   * Titre et icône de la ligne, tels qu'ils étaient à la dernière lecture de sa base : l'onglet
   * d'une ligne s'affiche et se restaure sans lire la base (20 000 lignes dans la base de
   * référence). Remis à jour dès que la base est ouverte.
   */
  title?: string;
  icon?: string;
  pinned?: boolean;
}

/** Libellé d'un onglet de ligne. */
export interface RowLabel {
  title: string;
  icon?: string;
}

/**
 * Clé d'un onglet : l'identifiant de la page, suivi de celui de la ligne s'il y en a une. Un
 * identifiant de page ne contient pas de « / » : la première barre sépare les deux sans ambiguïté.
 */
export const tabKey = (target: Target) =>
  target.rowId ? `${target.pageId}/${target.rowId}` : target.pageId;

/** Adresse d'une clé d'onglet (`tabKey`). */
export function targetOf(key: string): Target {
  const cut = key.indexOf('/');
  return cut < 0 ? { pageId: key } : { pageId: key.slice(0, cut), rowId: key.slice(cut + 1) };
}

export const sameTarget = (a: Target | null, b: Target | null) =>
  !!a && !!b && a.pageId === b.pageId && (a.rowId || null) === (b.rowId || null);

/** Onglet neuf pour `target`, sans épingle ni libellé. */
const tabFor = (target: Target): Tab =>
  target.rowId ? { pageId: target.pageId, rowId: target.rowId } : { pageId: target.pageId };

/** Nombre d'onglets épinglés (toujours les premiers). */
export const pinnedCount = (tabs: Tab[]) => tabs.filter((t) => t.pinned).length;

const indexOf = (tabs: Tab[], key: string | null) =>
  key ? tabs.findIndex((t) => tabKey(t) === key) : -1;

/**
 * Onglets après l'ouverture de `to` depuis l'onglet de `from` : l'onglet existant est gardé,
 * sinon la cible remplace celle de l'onglet courant (comme un lien dans un navigateur), ou
 * s'ouvre dans un nouvel onglet à sa droite (`newTab`, onglet courant épinglé ou absent).
 */
export function navigate(tabs: Tab[], from: Target | null, to: Target, newTab = false): Tab[] {
  if (indexOf(tabs, tabKey(to)) >= 0) return tabs;
  const current = from ? indexOf(tabs, tabKey(from)) : -1;
  if (!newTab && current >= 0 && !tabs[current].pinned) {
    return tabs.map((t, i) => (i === current ? tabFor(to) : t));
  }
  const at = Math.max(current >= 0 ? current + 1 : tabs.length, pinnedCount(tabs));
  return [...tabs.slice(0, at), tabFor(to), ...tabs.slice(at)];
}

/** Onglet à afficher quand l'onglet `key` se ferme : son voisin de droite, sinon de gauche. */
export function neighbour(tabs: Tab[], key: string): Tab | null {
  const i = indexOf(tabs, key);
  if (i < 0) return null;
  return tabs[i + 1] ?? tabs[i - 1] ?? null;
}

export const closeTab = (tabs: Tab[], key: string) => tabs.filter((t) => tabKey(t) !== key);

/** Ferme tous les onglets sauf `key` et les épinglés. */
export const closeOthers = (tabs: Tab[], key: string) =>
  tabs.filter((t) => t.pinned || tabKey(t) === key);

/** Ferme les onglets à droite de `key` (sauf épinglés). */
export function closeRight(tabs: Tab[], key: string): Tab[] {
  const i = indexOf(tabs, key);
  return i < 0 ? tabs : tabs.filter((t, j) => j <= i || t.pinned);
}

/**
 * Déplace un onglet à la place `to`, sans quitter son groupe (épinglés en tête, puis les
 * autres).
 */
export function moveTab(tabs: Tab[], key: string, to: number): Tab[] {
  const from = indexOf(tabs, key);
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
export function togglePin(tabs: Tab[], key: string): Tab[] {
  const tab = tabs.find((t) => tabKey(t) === key);
  if (!tab) return tabs;
  const rest = tabs.filter((t) => t !== tab);
  const { pinned, ...plain } = tab;
  const changed: Tab = pinned ? plain : { ...plain, pinned: true };
  const at = pinnedCount(rest);
  return [...rest.slice(0, at), changed, ...rest.slice(at)];
}

/**
 * Retire les onglets des pages disparues (supprimées, mises à la corbeille). L'onglet d'une ligne
 * part avec sa base ; l'inverse n'est pas vrai : fermer l'onglet d'une base garde ceux de ses
 * lignes.
 */
export function prune(tabs: Tab[], exists: (pageId: string) => boolean): Tab[] {
  const kept = tabs.filter((t) => exists(t.pageId));
  return kept.length === tabs.length ? tabs : kept;
}

/**
 * Onglets des lignes de la base `pageId`, mis d'accord avec elle : celui d'une ligne disparue
 * (`label` rend `null`) est retiré, les autres prennent le titre et l'icône du jour. Rend le même
 * tableau si rien ne change.
 */
export function syncRows(
  tabs: Tab[],
  pageId: string,
  label: (rowId: string) => RowLabel | null,
): Tab[] {
  let changed = false;
  const next: Tab[] = [];
  for (const tab of tabs) {
    if (tab.pageId !== pageId || !tab.rowId) {
      next.push(tab);
      continue;
    }
    const found = label(tab.rowId);
    if (!found) {
      changed = true;
      continue;
    }
    const icon = found.icon || undefined;
    if (tab.title === found.title && tab.icon === icon) {
      next.push(tab);
      continue;
    }
    changed = true;
    const { icon: _old, ...rest } = tab;
    next.push(icon ? { ...rest, title: found.title, icon } : { ...rest, title: found.title });
  }
  return changed ? next : tabs;
}

/** Onglet voisin (`step` : 1 suivant, -1 précédent), en boucle. */
export function cycle(tabs: Tab[], key: string | null, step: 1 | -1): Tab | null {
  if (!tabs.length) return null;
  const i = indexOf(tabs, key);
  const next = i < 0 ? 0 : (i + step + tabs.length) % tabs.length;
  return tabs[next];
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/** Adresse lue dans un réglage : `null` si elle n'en est pas une. */
function readTarget(item: unknown): Target | null {
  const pageId = text((item as Tab | null)?.pageId);
  if (!pageId) return null;
  const rowId = text((item as Tab | null)?.rowId);
  return rowId ? { pageId, rowId } : { pageId };
}

/**
 * Lecture tolérante des onglets enregistrés (réglage `ui.tabs`). Un onglet d'une version d'avant
 * le lot R1.2 n'a pas de `rowId` : il se relit tel quel, comme l'onglet d'une page.
 */
export function readTabs(value: unknown): Tab[] {
  const list = (value as { tabs?: unknown } | null)?.tabs;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const item of list) {
    const target = readTarget(item);
    if (!target || seen.has(tabKey(target))) continue;
    seen.add(tabKey(target));
    const tab = tabFor(target);
    if (tab.rowId) {
      const title = text((item as Tab).title);
      const icon = text((item as Tab).icon);
      if (title !== undefined) tab.title = title;
      if (icon) tab.icon = icon;
    }
    if ((item as Tab).pinned) tab.pinned = true;
    tabs.push(tab);
  }
  // Épinglés en tête, même si le réglage a été modifié à la main.
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
}

/**
 * Ligne qui était affichée en pleine page à la fermeture (`active` du réglage `ui.tabs`), si
 * c'est une ligne de la page `pageId`, celle que l'application rouvre. La dernière page ouverte
 * reste enregistrée à part, sans la ligne : une version d'avant y lit la base.
 */
export function readActiveRow(value: unknown, pageId: string | null): string | null {
  const active = readTarget((value as { active?: unknown } | null)?.active);
  return active?.rowId && active.pageId === pageId ? active.rowId : null;
}
