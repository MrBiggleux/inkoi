/**
 * Comparer une version avec la page actuelle (V1.5, ADR 0018 §5), sans React : ce qui a été
 * ajouté, retiré ou modifié depuis la version. « Avant » : la version ; « après » : la page.
 */
import { plainText, type PMNode } from '@/features/export/prosemirror';

export type Change = 'added' | 'removed' | 'modified';

/** Opération d'un diff de séquences : élément gardé, retiré (avant seul) ou ajouté (après seul). */
export type SeqOp<T> =
  { op: 'same'; before: T; after: T } | { op: 'removed'; before: T } | { op: 'added'; after: T };

/** Au-delà (produit des longueurs du milieu), pas de LCS : tout le milieu est retiré puis ajouté. */
const LCS_LIMIT = 4_000_000;

/**
 * Diff de deux séquences : préfixe et suffixe communs d'abord (le cas courant : quelques blocs
 * changés dans un long document), puis plus longue sous-suite commune sur le milieu.
 */
export function diffSequence<T>(
  before: readonly T[],
  after: readonly T[],
  same: (a: T, b: T) => boolean = (a, b) => a === b,
): SeqOp<T>[] {
  let start = 0;
  while (start < before.length && start < after.length && same(before[start], after[start]))
    start++;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && same(before[endB - 1], after[endA - 1])) {
    endB--;
    endA--;
  }
  const head: SeqOp<T>[] = before
    .slice(0, start)
    .map((b, i) => ({ op: 'same', before: b, after: after[i] }));
  const tail: SeqOp<T>[] = before
    .slice(endB)
    .map((b, i) => ({ op: 'same', before: b, after: after[endA + i] }));
  const midB = before.slice(start, endB);
  const midA = after.slice(start, endA);
  const n = midB.length;
  const m = midA.length;
  const middle: SeqOp<T>[] = [];
  if (n * m > LCS_LIMIT) {
    middle.push(...midB.map((b) => ({ op: 'removed' as const, before: b })));
    middle.push(...midA.map((a) => ({ op: 'added' as const, after: a })));
  } else {
    // Longueurs des plus longues sous-suites communes des suffixes (ligne par ligne).
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        table[i * width + j] = same(midB[i], midA[j])
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (same(midB[i], midA[j])) {
        middle.push({ op: 'same', before: midB[i++], after: midA[j++] });
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
        middle.push({ op: 'removed', before: midB[i++] });
      } else {
        middle.push({ op: 'added', after: midA[j++] });
      }
    }
    while (i < n) middle.push({ op: 'removed', before: midB[i++] });
    while (j < m) middle.push({ op: 'added', after: midA[j++] });
  }
  return [...head, ...middle, ...tail];
}

/** Morceau de texte d'un bloc modifié : gardé, ajouté ou retiré. */
export interface TextPart {
  text: string;
  change?: 'added' | 'removed';
}

/** Mots changés entre deux textes (les espaces restent avec leurs mots). */
export function diffWords(before: string, after: string): TextPart[] {
  const words = (text: string) => text.match(/\s*\S+|\s+/gu) ?? [];
  const parts: TextPart[] = [];
  const push = (text: string, change?: TextPart['change']) => {
    const last = parts[parts.length - 1];
    if (last && last.change === change) last.text += text;
    else parts.push(change ? { text, change } : { text });
  };
  for (const op of diffSequence(words(before), words(after), (a, b) => a.trim() === b.trim())) {
    if (op.op === 'same') push(op.after);
    else if (op.op === 'removed') push(op.before, 'removed');
    else push(op.after, 'added');
  }
  return parts;
}

/** Part de mots communs à partir de laquelle deux blocs sont « le même, modifié ». */
const SIMILAR = 0.4;

/** Mots communs rapportés au plus long des deux textes (0 à 1 ; deux textes vides : 1). */
export function similarity(a: string, b: string): number {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const wa = words(a);
  const wb = words(b);
  if (!wa.length && !wb.length) return 1;
  const pool = new Map<string, number>();
  for (const w of wa) pool.set(w, (pool.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wb) {
    const left = pool.get(w) ?? 0;
    if (left > 0) {
      shared++;
      pool.set(w, left - 1);
    }
  }
  return shared / Math.max(wa.length, wb.length);
}

/** Changement d'un document : un bloc ajouté, retiré ou modifié, ou des blocs inchangés. */
export type DocEntry =
  | { change: 'same'; count: number }
  | { change: 'added' | 'removed'; type: string; text: string }
  | { change: 'modified'; type: string; parts: TextPart[] };

const blocksOf = (content: unknown): PMNode[] => {
  const blocks = (content as { content?: unknown } | null)?.content;
  return Array.isArray(blocks) ? (blocks as PMNode[]) : [];
};

/**
 * Blocs de premier niveau comparés : un bloc retiré suivi d'un bloc ajouté de même type, à la
 * même place, est un bloc modifié (mots changés surlignés).
 */
export function compareDocuments(before: unknown, after: unknown): DocEntry[] {
  const key = (block: PMNode) => JSON.stringify(block);
  const keyed = (blocks: PMNode[]) => blocks.map((block) => ({ block, key: key(block) }));
  const ops = diffSequence(
    keyed(blocksOf(before)),
    keyed(blocksOf(after)),
    (a, b) => a.key === b.key,
  );
  const entries: DocEntry[] = [];
  let removed: PMNode[] = [];
  let added: PMNode[] = [];
  const flush = () => {
    // Chaque bloc ajouté est rapproché du bloc retiré le plus semblable (même type, assez de mots
    // communs), sans croiser l'ordre : c'est alors une modification ; les autres restent seuls.
    let from = 0;
    // Blocs ajoutés sans pendant : montrés après les blocs retirés qui les précèdent.
    let alone: PMNode[] = [];
    const pushAlone = () => {
      for (const now of alone)
        entries.push({ change: 'added', type: now.type, text: plainText(now) });
      alone = [];
    };
    for (const now of added) {
      const text = plainText(now);
      let best = -1;
      let score = SIMILAR;
      for (let i = from; i < removed.length; i++) {
        if (removed[i].type !== now.type) continue;
        const similar = similarity(plainText(removed[i]), text);
        if (similar >= score) {
          best = i;
          score = similar;
        }
      }
      if (best < 0) {
        alone.push(now);
        continue;
      }
      for (const was of removed.slice(from, best))
        entries.push({ change: 'removed', type: was.type, text: plainText(was) });
      pushAlone();
      entries.push({
        change: 'modified',
        type: now.type,
        parts: diffWords(plainText(removed[best]), text),
      });
      from = best + 1;
    }
    for (const was of removed.slice(from))
      entries.push({ change: 'removed', type: was.type, text: plainText(was) });
    pushAlone();
    removed = [];
    added = [];
  };
  for (const op of ops) {
    if (op.op === 'removed') removed.push(op.before.block);
    else if (op.op === 'added') added.push(op.after.block);
    else {
      flush();
      const last = entries[entries.length - 1];
      if (last?.change === 'same') last.count++;
      else entries.push({ change: 'same', count: 1 });
    }
  }
  flush();
  return entries;
}

/** Changement d'une ligne de base. */
export interface RowEntry {
  change: Change;
  id: string;
  title: string;
  /** Ligne modifiée : colonnes changées, valeurs avant et après (texte). */
  cells: { name: string; before: string; after: string }[];
  /** Contenu riche de la fiche modifié. */
  contentChanged: boolean;
}

export interface DatabaseComparison {
  columns: { added: string[]; removed: string[]; renamed: [string, string][] };
  rows: RowEntry[];
}

interface Property {
  id: string;
  name?: string;
  type?: string;
}
interface Row {
  id: string;
  cells?: Record<string, unknown>;
  content?: unknown;
}

const listOf = <T>(content: unknown, key: string): T[] => {
  const value = (content as Record<string, unknown> | null)?.[key];
  return Array.isArray(value) ? (value as T[]) : [];
};

/** Valeur de cellule en texte, pour la montrer avant et après. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Lignes ajoutées, retirées ou modifiées (par identifiant), colonnes changées. */
export function compareDatabases(before: unknown, after: unknown): DatabaseComparison {
  const propsBefore = listOf<Property>(before, 'properties');
  const propsAfter = listOf<Property>(after, 'properties');
  const byId = (list: Property[]) => new Map(list.map((p) => [p.id, p]));
  const pb = byId(propsBefore);
  const pa = byId(propsAfter);
  const nameOf = (id: string) => pa.get(id)?.name ?? pb.get(id)?.name ?? id;
  const columns: DatabaseComparison['columns'] = {
    added: propsAfter.filter((p) => !pb.has(p.id)).map((p) => p.name ?? p.id),
    removed: propsBefore.filter((p) => !pa.has(p.id)).map((p) => p.name ?? p.id),
    renamed: propsAfter
      .filter((p) => pb.has(p.id) && (pb.get(p.id)?.name ?? '') !== (p.name ?? ''))
      .map((p) => [pb.get(p.id)?.name ?? '', p.name ?? '']),
  };
  const titleId =
    propsAfter.find((p) => p.type === 'title')?.id ??
    propsBefore.find((p) => p.type === 'title')?.id;
  const title = (row: Row) => cellText(titleId ? row.cells?.[titleId] : undefined);
  const rowsBefore = listOf<Row>(before, 'rows');
  const rowsAfter = listOf<Row>(after, 'rows');
  const rb = new Map(rowsBefore.map((r) => [r.id, r]));
  const ra = new Set(rowsAfter.map((r) => r.id));
  const rows: RowEntry[] = [];
  for (const row of rowsAfter) {
    const was = rb.get(row.id);
    if (!was) {
      rows.push({
        change: 'added',
        id: row.id,
        title: title(row),
        cells: [],
        contentChanged: false,
      });
      continue;
    }
    const ids = new Set([...Object.keys(was.cells ?? {}), ...Object.keys(row.cells ?? {})]);
    const cells = [...ids]
      .filter((id) => JSON.stringify(was.cells?.[id]) !== JSON.stringify(row.cells?.[id]))
      .map((id) => ({
        name: nameOf(id),
        before: cellText(was.cells?.[id]),
        after: cellText(row.cells?.[id]),
      }));
    const contentChanged =
      JSON.stringify(was.content ?? null) !== JSON.stringify(row.content ?? null);
    if (cells.length || contentChanged)
      rows.push({ change: 'modified', id: row.id, title: title(row), cells, contentChanged });
  }
  for (const row of rowsBefore)
    if (!ra.has(row.id))
      rows.push({
        change: 'removed',
        id: row.id,
        title: title(row),
        cells: [],
        contentChanged: false,
      });
  return { columns, rows };
}

/** Page d'un carnet changée : son numéro avant et après (1 et suivants), et les deux états. */
export interface NotebookEntry {
  change: Change;
  id: string;
  before: number | null;
  after: number | null;
  strokes: [number, number];
}

/** Pages d'un carnet ajoutées, retirées ou modifiées (par identifiant). */
export function compareNotebooks(before: unknown, after: unknown): NotebookEntry[] {
  type Page = { id: string; strokes?: unknown[]; strokeCount?: number };
  const pagesBefore = listOf<Page>(before, 'pages');
  const pagesAfter = listOf<Page>(after, 'pages');
  const strokes = (page?: Page) => page?.strokes?.length ?? page?.strokeCount ?? 0;
  const indexBefore = new Map(pagesBefore.map((p, i) => [p.id, i]));
  const indexAfter = new Map(pagesAfter.map((p, i) => [p.id, i]));
  const entries: NotebookEntry[] = [];
  pagesAfter.forEach((page, i) => {
    const at = indexBefore.get(page.id);
    const was = at === undefined ? undefined : pagesBefore[at];
    if (!was)
      entries.push({
        change: 'added',
        id: page.id,
        before: null,
        after: i + 1,
        strokes: [0, strokes(page)],
      });
    else if (JSON.stringify(was) !== JSON.stringify(page))
      entries.push({
        change: 'modified',
        id: page.id,
        before: (at ?? 0) + 1,
        after: i + 1,
        strokes: [strokes(was), strokes(page)],
      });
  });
  pagesBefore.forEach((page, i) => {
    if (!indexAfter.has(page.id))
      entries.push({
        change: 'removed',
        id: page.id,
        before: i + 1,
        after: null,
        strokes: [strokes(page), 0],
      });
  });
  return entries;
}

/** Forme ou liaison d'un diagramme changée. */
export interface DiagramEntry {
  change: Change;
  kind: 'node' | 'edge';
  id: string;
  text: string;
}

/** Formes et liaisons ajoutées, retirées ou modifiées (par identifiant). */
export function compareDiagrams(before: unknown, after: unknown): DiagramEntry[] {
  type Item = { id: string; text?: string; label?: string };
  const entries: DiagramEntry[] = [];
  for (const kind of ['node', 'edge'] as const) {
    const key = kind === 'node' ? 'nodes' : 'edges';
    const was = new Map(listOf<Item>(before, key).map((item) => [item.id, item]));
    const now = listOf<Item>(after, key);
    const text = (item: Item) => item.text ?? item.label ?? '';
    for (const item of now) {
      const old = was.get(item.id);
      if (!old) entries.push({ change: 'added', kind, id: item.id, text: text(item) });
      else if (JSON.stringify(old) !== JSON.stringify(item))
        entries.push({ change: 'modified', kind, id: item.id, text: text(item) });
      was.delete(item.id);
    }
    for (const item of was.values())
      entries.push({ change: 'removed', kind, id: item.id, text: text(item) });
  }
  return entries;
}

/** Autres types : champs de premier niveau du contenu qui ont changé. */
export function changedFields(before: unknown, after: unknown): string[] {
  const object = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const b = object(before);
  const a = object(after);
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((key) => JSON.stringify(b[key]) !== JSON.stringify(a[key]))
    .sort();
}

/** Nombre d'ajouts, de retraits et de modifications d'une liste de changements. */
export function countChanges(entries: readonly { change: string }[]): Record<Change, number> {
  const counts: Record<Change, number> = { added: 0, removed: 0, modified: 0 };
  for (const entry of entries)
    if (entry.change === 'added' || entry.change === 'removed' || entry.change === 'modified')
      counts[entry.change]++;
  return counts;
}
