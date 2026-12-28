/**
 * Tableau de bord (C6.1, `docs/formats/dashboard.md`) : widgets placés sur une grille de
 * `COLUMNS` colonnes, chacun avec sa requête (exécutée par le cœur, `dashboard_run`) et son rendu.
 * Fonctions pures : déplacer, redimensionner, ajouter ou retirer un widget rend un nouveau contenu
 * sans chevauchement, tassé vers le haut.
 */
import type { Property } from '@/features/database/model';
import { uid } from '@/lib/id';

export const COLUMNS = 12;
export const MIN_W = 2;
export const MIN_H = 1;
export const MAX_H = 8;

export type ChartKind = 'bar' | 'line' | 'area' | 'donut';
export const CHART_KINDS: readonly ChartKind[] = ['bar', 'line', 'area', 'donut'];

/**
 * Rendu d'un widget : nombre de lignes (C6.1), note, indicateur, graphique, liste filtrée ou frise
 * (C6.2), widgets GitHub (C6.3) et Jira (C6.5). Un type inconnu (version plus récente) est gardé tel quel.
 */
export type WidgetView =
  | { type: 'count' }
  | { type: 'note'; text: string }
  | { type: 'metric' }
  | { type: 'chart'; chart: ChartKind }
  | { type: 'list' }
  | { type: 'timeline'; propertyId: string }
  | { type: 'github'; source: string; [key: string]: unknown }
  | { type: 'jira'; source: string; [key: string]: unknown }
  | { type: string; [key: string]: unknown };

/** Types de widget que l'on peut ajouter, dans l'ordre de la barre d'outils. */
export const WIDGET_TYPES = [
  'metric',
  'chart',
  'list',
  'timeline',
  'count',
  'note',
  'github',
  'jira',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export type AggregateOp = 'count' | 'sum' | 'avg' | 'min' | 'max';
export const AGGREGATE_OPS: readonly AggregateOp[] = ['count', 'sum', 'avg', 'min', 'max'];
export type Bucket = 'day' | 'week' | 'month' | 'year';
export const BUCKETS: readonly Bucket[] = ['day', 'week', 'month', 'year'];

/** Propriétés calculées par l'interface : le cœur ne sait ni les agréger ni les regrouper. */
const COMPUTED = new Set(['formula', 'relation', 'rollup']);

/** Propriétés qu'une requête peut lire. */
export const usableProperties = (properties: Property[]) =>
  properties.filter((p) => !COMPUTED.has(p.type));

/** Propriétés par lesquelles un graphique peut regrouper les lignes. */
export const groupableProperties = (properties: Property[]) =>
  usableProperties(properties).filter((p) => p.type !== 'files' && p.type !== 'title');

/** Groupes d'un graphique ; les suivants sont réunis dans « Autres ». */
export const CHART_GROUPS = 12;

/** Ce que le cœur calcule pour un widget en plus du nombre de lignes (`summarize_rows`). */
export interface SummarySpec {
  aggregate?: { op: AggregateOp; propertyId?: string | null } | null;
  groupBy?: { propertyId: string; bucket?: Bucket | null; limit?: number } | null;
  rows?: { limit?: number; propertyIds?: string[] } | null;
}

/**
 * Requête : les lignes d'une base, d'une de ses vues, des filtres propres et des tris (C6.1),
 * puis agrégat, regroupement et premières lignes (C6.2).
 */
export interface WidgetQuery extends SummarySpec {
  source: 'database';
  pageId: string;
  viewId?: string | null;
  filters?: unknown[];
  filterMode?: 'and' | 'or';
  sorts?: { propertyId: string; direction: 'asc' | 'desc' }[];
  [key: string]: unknown;
}

export interface Widget {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  view: WidgetView;
  query?: WidgetQuery | null;
  [key: string]: unknown;
}

export interface DashboardContent {
  widgets: Widget[];
  [key: string]: unknown;
}

const int = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;

const clampBox = (w: Widget): Widget => {
  const width = Math.min(COLUMNS, Math.max(MIN_W, w.w));
  return {
    ...w,
    w: width,
    h: Math.min(MAX_H, Math.max(MIN_H, w.h)),
    x: Math.min(COLUMNS - width, Math.max(0, w.x)),
    y: Math.max(0, w.y),
  };
};

/** Contenu lu (page neuve, champs manquants ou hors grille), champs inconnus gardés. */
export function readDashboard(raw: unknown): DashboardContent {
  const object = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const list = (object as { widgets?: unknown }).widgets;
  const widgets = (Array.isArray(list) ? list : [])
    .filter((w): w is Record<string, unknown> => !!w && typeof w === 'object')
    .filter((w) => typeof w.id === 'string' && w.id !== '')
    .map((w) => {
      const view =
        w.view &&
        typeof w.view === 'object' &&
        typeof (w.view as { type?: unknown }).type === 'string'
          ? (w.view as WidgetView)
          : ({ type: 'note', text: '' } as WidgetView);
      return clampBox({
        ...w,
        id: w.id as string,
        title: typeof w.title === 'string' ? w.title : '',
        x: int(w.x, 0),
        y: int(w.y, 0),
        w: int(w.w, 3),
        h: int(w.h, 2),
        view,
        query: (w.query as WidgetQuery | null | undefined) ?? null,
      });
    });
  return { ...(object as Record<string, unknown>), widgets: settle(widgets, null) };
}

export const overlaps = (a: Widget, b: Widget) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Plus aucun chevauchement : le widget `fixed` (celui que l'on déplace) garde sa place, les autres
 * descendent juste en dessous de ce qu'ils touchent ; puis tout remonte autant que possible.
 */
export function settle(widgets: Widget[], fixed: string | null): Widget[] {
  const order = [...widgets].sort((a, b) =>
    a.id === fixed ? -1 : b.id === fixed ? 1 : a.y - b.y || a.x - b.x,
  );
  const placed: Widget[] = [];
  for (const widget of order) {
    let next = widget;
    // Le widget fixé passe en premier : il ne bouge pas.
    for (;;) {
      const hit = placed.find((p) => overlaps(p, next));
      if (!hit) break;
      next = { ...next, y: hit.y + hit.h };
    }
    placed.push(next);
  }
  // Tassement vers le haut, dans l'ordre des lignes (le widget fixé compris : rien au-dessus).
  const packed: Widget[] = [];
  for (const widget of [...placed].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let next = { ...widget, y: 0 };
    for (;;) {
      const hit = packed.find((p) => overlaps(p, next));
      if (!hit) break;
      next = { ...next, y: hit.y + hit.h };
    }
    // Ne descend jamais : il reste où il était s'il ne pouvait pas monter.
    packed.push(next.y <= widget.y ? next : widget);
  }
  // Ordre d'origine gardé (ordre de lecture au clavier recalculé par `readingOrder`).
  return widgets.map((w) => packed.find((p) => p.id === w.id)!);
}

/** Widgets dans l'ordre de lecture (lignes, puis colonnes) : ordre de tabulation. */
export const readingOrder = (widgets: Widget[]) =>
  [...widgets].sort((a, b) => a.y - b.y || a.x - b.x);

const replace = (content: DashboardContent, next: Widget, fixed = true): DashboardContent => ({
  ...content,
  widgets: settle(
    content.widgets.map((w) => (w.id === next.id ? clampBox(next) : w)),
    fixed ? next.id : null,
  ),
});

/** Place un widget à une case de la grille (glisser-déposer). */
export function placeWidget(
  content: DashboardContent,
  id: string,
  at: { x: number; y: number },
): DashboardContent {
  const widget = content.widgets.find((w) => w.id === id);
  if (!widget || (widget.x === at.x && widget.y === at.y)) return content;
  return replace(content, { ...widget, x: at.x, y: at.y });
}

/** Déplace d'un pas (clavier). */
export function moveWidget(
  content: DashboardContent,
  id: string,
  dx: number,
  dy: number,
): DashboardContent {
  const widget = content.widgets.find((w) => w.id === id);
  if (!widget) return content;
  // Monter d'une ligne : passer au-dessus du widget qui le précède dans la colonne.
  if (dy < 0) {
    const above = content.widgets
      .filter((w) => w.id !== id && w.y + w.h <= widget.y)
      .filter((w) => w.x < widget.x + widget.w && widget.x < w.x + w.w)
      .sort((a, b) => b.y + b.h - (a.y + a.h))[0];
    if (!above) return content;
    return replace(content, { ...widget, y: above.y });
  }
  if (dy > 0) {
    const below = content.widgets
      .filter((w) => w.id !== id && w.y >= widget.y + widget.h)
      .filter((w) => w.x < widget.x + widget.w && widget.x < w.x + w.w)
      .sort((a, b) => a.y - b.y)[0];
    if (!below) return content;
    // Après le widget du dessous : celui-ci remonte à sa place.
    return replace({ ...content }, { ...widget, y: below.y + below.h }, false);
  }
  return placeWidget(content, id, { x: widget.x + dx, y: widget.y });
}

/** Agrandit ou réduit (clavier, poignée). */
export function resizeWidget(
  content: DashboardContent,
  id: string,
  size: { w: number; h: number },
): DashboardContent {
  const widget = content.widgets.find((w) => w.id === id);
  if (!widget) return content;
  const next = clampBox({
    ...widget,
    ...size,
    x: Math.min(widget.x, COLUMNS - Math.max(MIN_W, size.w)),
  });
  if (next.w === widget.w && next.h === widget.h && next.x === widget.x) return content;
  return replace(content, next);
}

/** Nouveau widget, posé sous les autres (ou à côté s'il y a la place sur la dernière ligne). */
export function addWidget(
  content: DashboardContent,
  widget: Omit<Widget, 'id' | 'x' | 'y'> & { id?: string },
): DashboardContent {
  const added: Widget = clampBox({ ...widget, id: widget.id ?? uid(), x: 0, y: 0 } as Widget);
  const bottom = Math.max(0, ...content.widgets.map((w) => w.y + w.h));
  // Première place libre en lisant la grille ligne à ligne.
  for (let y = 0; y <= bottom; y++) {
    for (let x = 0; x + added.w <= COLUMNS; x++) {
      const candidate = { ...added, x, y };
      if (!content.widgets.some((w) => overlaps(w, candidate))) {
        return { ...content, widgets: [...content.widgets, candidate] };
      }
    }
  }
  return { ...content, widgets: [...content.widgets, { ...added, y: bottom }] };
}

export function updateWidget(
  content: DashboardContent,
  id: string,
  patch: Partial<Omit<Widget, 'id'>>,
): DashboardContent {
  const widget = content.widgets.find((w) => w.id === id);
  if (!widget) return content;
  return replace(content, { ...widget, ...patch }, false);
}

export function removeWidget(content: DashboardContent, id: string): DashboardContent {
  if (!content.widgets.some((w) => w.id === id)) return content;
  return {
    ...content,
    widgets: settle(
      content.widgets.filter((w) => w.id !== id),
      null,
    ),
  };
}

/** Clé des requêtes : les résultats ne sont recalculés que si l'une d'elles change. */
export const queriesKey = (content: DashboardContent) =>
  JSON.stringify(content.widgets.map((w) => [w.id, w.query ?? null]));

/** Case de la grille sous un point, d'après la taille de la grille à l'écran. */
export function cellAt(
  point: { x: number; y: number },
  grid: { left: number; top: number; width: number },
  rowHeight: number,
  gap: number,
): { x: number; y: number } {
  const column = (grid.width + gap) / COLUMNS;
  return {
    x: Math.max(0, Math.min(COLUMNS - 1, Math.floor((point.x - grid.left) / column))),
    y: Math.max(0, Math.floor((point.y - grid.top) / (rowHeight + gap))),
  };
}
