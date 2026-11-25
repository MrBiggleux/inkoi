/**
 * Historique des versions (V1.3, ADR 0018 §5) : mise en forme de la liste du panneau, sans React.
 * Le cœur range et lit les versions ; ici, seulement le regroupement par jour et les résumés.
 */
import type { PageKind, VersionSummary } from '@/lib/types';

/** Ligne de la liste virtualisée : un en-tête de jour, ou une version. */
export type VersionRow =
  { type: 'day'; key: string; date: Date } | { type: 'version'; version: VersionSummary };

/** Jour local (AAAA-MM-JJ) d'un instant : deux versions du même soir restent ensemble. */
export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Liste à plat, la plus récente d'abord, un en-tête avant chaque nouveau jour. */
export function versionRows(versions: readonly VersionSummary[]): VersionRow[] {
  const rows: VersionRow[] = [];
  let day = '';
  for (const version of versions) {
    const date = new Date(version.createdAt);
    const key = localDay(date);
    if (key !== day) {
      day = key;
      rows.push({ type: 'day', key, date });
    }
    rows.push({ type: 'version', version });
  }
  return rows;
}

/** Jour relatif d'un en-tête : aujourd'hui, hier, sinon la date. */
export function relativeDay(key: string, now: Date): 'today' | 'yesterday' | null {
  if (key === localDay(now)) return 'today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return key === localDay(yesterday) ? 'yesterday' : null;
}

/** Unité des morceaux d'une version selon le type de la page (blocs, lignes, pages). */
export function partsUnit(kind: PageKind): 'blocks' | 'rows' | 'pages' | null {
  switch (kind) {
    case 'document':
      return 'blocks';
    case 'database':
      return 'rows';
    case 'notebook':
      return 'pages';
    default:
      return null;
  }
}

/** Version voisine dans la liste (plus ancienne : `1`, plus récente : `-1`). */
export function neighbour(
  versions: readonly VersionSummary[],
  id: string,
  step: 1 | -1,
): VersionSummary | null {
  const index = versions.findIndex((v) => v.id === id);
  if (index < 0) return null;
  return versions[index + step] ?? null;
}

/** Au-delà, l'aperçu d'une base ne montre que les premières lignes (rendu sous 200 ms). */
export const PREVIEW_ROWS = 500;

/** Contenu d'une base réduit à ses premières lignes pour l'aperçu ; `total` : leur nombre réel. */
export function previewContent(
  kind: PageKind,
  content: unknown,
): { content: unknown; total: number } {
  if (kind !== 'database' || !content || typeof content !== 'object') return { content, total: 0 };
  const rows = (content as { rows?: unknown }).rows;
  if (!Array.isArray(rows) || rows.length <= PREVIEW_ROWS) return { content, total: 0 };
  return { content: { ...content, rows: rows.slice(0, PREVIEW_ROWS) }, total: rows.length };
}
