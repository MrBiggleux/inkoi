import type { BookPart } from '@/lib/types';

/**
 * Plan du livre (L1.2) : règles pures de l'affichage et de la réorganisation, sur la liste à
 * plat du cœur (`book_outline` : parties dans l'ordre de l'arbre, avec leur profondeur). Un
 * manuscrit importé peut donner des centaines de parties : on replie, on filtre, on choisit
 * plusieurs lignes et on les regroupe. Les déplacements eux-mêmes passent par le cœur (ADR 0006).
 */

export interface PlanRow {
  part: BookPart;
  /** Rang dans le plan complet. */
  index: number;
  /** La partie a des sous-parties (on peut la replier). */
  hasChildren: boolean;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Index de la partie parente de `index` (la plus proche au-dessus, un niveau plus haut), ou -1. */
export function parentIndex(parts: readonly BookPart[], index: number): number {
  const depth = parts[index]?.depth ?? 0;
  for (let i = index - 1; i >= 0; i--) if (parts[i].depth < depth) return i;
  return -1;
}

/** Fin (exclue) de la branche de `index` : la partie et toutes ses sous-parties. */
export function branchEnd(parts: readonly BookPart[], index: number): number {
  const depth = parts[index].depth;
  let end = index + 1;
  while (end < parts.length && parts[end].depth > depth) end++;
  return end;
}

/**
 * Lignes visibles : sans filtre, les branches repliées cachent leurs sous-parties ; avec un
 * filtre (titre, sans accents ni casse), les parties trouvées et leurs ancêtres, tout déplié.
 */
export function planRows(
  parts: readonly BookPart[],
  collapsed: ReadonlySet<string>,
  query = '',
): PlanRow[] {
  const row = (index: number): PlanRow => ({
    part: parts[index],
    index,
    hasChildren: (parts[index + 1]?.depth ?? -1) > parts[index].depth,
  });
  const q = fold(query.trim());
  if (q) {
    const keep = new Set<number>();
    parts.forEach((part, i) => {
      if (!fold(part.title).includes(q)) return;
      for (let at = i; at >= 0 && !keep.has(at); at = parentIndex(parts, at)) keep.add(at);
    });
    return [...keep].sort((a, b) => a - b).map(row);
  }
  const rows: PlanRow[] = [];
  for (let i = 0; i < parts.length; i++) {
    rows.push(row(i));
    if (collapsed.has(parts[i].id)) i = branchEnd(parts, i) - 1;
  }
  return rows;
}

/** Parties qui ont des sous-parties (« Tout replier »). */
export function branches(parts: readonly BookPart[]): string[] {
  return parts.filter((p, i) => (parts[i + 1]?.depth ?? -1) > p.depth).map((p) => p.id);
}

/**
 * Parties choisies sans celles dont un ancêtre est aussi choisi (elles le suivent), dans l'ordre
 * du plan.
 */
export function topSelection(parts: readonly BookPart[], selected: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let skipUntil = -1;
  parts.forEach((part, i) => {
    if (i < skipUntil || !selected.has(part.id)) return;
    out.push(part.id);
    skipUntil = branchEnd(parts, i);
  });
  return out;
}

/** Identifiants des lignes visibles de `fromId` à `toId` compris (Maj + clic). */
export function rowRange(rows: readonly PlanRow[], fromId: string, toId: string): string[] {
  const a = rows.findIndex((r) => r.part.id === fromId);
  const b = rows.findIndex((r) => r.part.id === toId);
  if (b < 0) return [];
  if (a < 0) return [toId];
  const [start, end] = a <= b ? [a, b] : [b, a];
  return rows.slice(start, end + 1).map((r) => r.part.id);
}

/** Destination d'un déplacement : sous `parentId` (le livre ou une partie), avant `beforeId`. */
export interface PlanMove {
  parentId: string;
  beforeId: string | null;
}

/** Descendre d'un niveau (Alt + →) : dans la sœur qui précède, à la fin. `null` : impossible. */
export function indentMove(parts: readonly BookPart[], id: string): PlanMove | null {
  const index = parts.findIndex((p) => p.id === id);
  if (index < 0) return null;
  const depth = parts[index].depth;
  for (let i = index - 1; i >= 0 && parts[i].depth >= depth; i--)
    if (parts[i].depth === depth) return { parentId: parts[i].id, beforeId: null };
  return null;
}

/**
 * Monter d'un niveau (Alt + ←) : juste après sa partie parente, parmi les sœurs de celle-ci.
 * `null` pour une partie déjà au premier niveau du livre.
 */
export function outdentMove(
  parts: readonly BookPart[],
  id: string,
  bookId: string,
): PlanMove | null {
  const index = parts.findIndex((p) => p.id === id);
  const parent = parentIndex(parts, index);
  if (index < 0 || parent < 0) return null;
  const grand = parentIndex(parts, parent);
  const after = branchEnd(parts, parent);
  const next = parts[after];
  return {
    parentId: grand < 0 ? bookId : parts[grand].id,
    beforeId: next && next.depth === parts[parent].depth ? next.id : null,
  };
}

/** Où créer la partie qui regroupe une sélection : à la place de sa première partie. */
export function groupPlace(
  parts: readonly BookPart[],
  ids: readonly string[],
  bookId: string,
): PlanMove | null {
  const first = parts.findIndex((p) => p.id === ids[0]);
  if (first < 0) return null;
  const parent = parentIndex(parts, first);
  return { parentId: parent < 0 ? bookId : parts[parent].id, beforeId: parts[first].id };
}

/** Parties repliées, gardées par livre dans le stockage local (confort propre à l'appareil). */
const STORAGE_KEY = 'inkoi.bookPlan.collapsed';

export function loadCollapsed(bookId: string): Set<string> {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    const list = all[bookId];
    return new Set(Array.isArray(list) ? list.filter((v) => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveCollapsed(bookId: string, collapsed: ReadonlySet<string>) {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    if (collapsed.size) all[bookId] = [...collapsed];
    else delete all[bookId];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Stockage indisponible : le plan reste replié pour cette séance seulement.
  }
}
