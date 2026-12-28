/**
 * Graphique d'une base dans un document (#21, bloc `databaseChart`) : le bloc ne garde que le
 * réglage, à plat dans ses attributs. Il devient un widget « Graphique » pour être calculé par le
 * cœur (`dashboard_run`), dessiné et réglé comme dans un tableau de bord. Fonctions pures.
 */
import type { Property } from '@/features/database/model';
import type { MessageKey } from '@/i18n';
import type { WidgetResult } from '@/lib/types';
import { measureName } from './format';
import {
  AGGREGATE_OPS,
  BUCKETS,
  CHART_GROUPS,
  CHART_KINDS,
  groupableProperties,
  type AggregateOp,
  type Bucket,
  type ChartKind,
  type Widget,
} from './model';

/** Attributs du bloc. `pageId` : la base ; `groupBy` : la propriété qui regroupe les lignes. */
export interface DatabaseChartAttrs {
  pageId: string | null;
  viewId: string | null;
  title: string;
  chart: ChartKind;
  op: AggregateOp;
  /** Propriété numérique du calcul ; aucune pour un nombre de lignes. */
  propertyId: string | null;
  groupBy: string | null;
  bucket: Bucket | null;
}

export const EMPTY_CHART: DatabaseChartAttrs = {
  pageId: null,
  viewId: null,
  title: '',
  chart: 'bar',
  op: 'count',
  propertyId: null,
  groupBy: null,
  bucket: null,
};

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  list.find((item) => item === value) ?? null;

/** Attributs relus (document importé, synchronisé, d'une autre version) : valeurs connues. */
export function readChart(raw: Record<string, unknown> | null | undefined): DatabaseChartAttrs {
  return {
    pageId: text(raw?.pageId),
    viewId: text(raw?.viewId),
    title: text(raw?.title) ?? '',
    chart: oneOf(CHART_KINDS, raw?.chart) ?? 'bar',
    op: oneOf(AGGREGATE_OPS, raw?.op) ?? 'count',
    propertyId: text(raw?.propertyId),
    groupBy: text(raw?.groupBy),
    bucket: oneOf(BUCKETS, raw?.bucket),
  };
}

/** Le widget équivalent : `null` tant que la base n'est pas choisie. */
export function chartWidget(attrs: DatabaseChartAttrs, id = 'chart'): Widget | null {
  if (!attrs.pageId) return null;
  return {
    id,
    title: attrs.title,
    x: 0,
    y: 0,
    w: 6,
    h: 3,
    view: { type: 'chart', chart: attrs.chart },
    query: {
      source: 'database',
      pageId: attrs.pageId,
      viewId: attrs.viewId,
      aggregate: { op: attrs.op, propertyId: attrs.op === 'count' ? null : attrs.propertyId },
      groupBy: attrs.groupBy
        ? { propertyId: attrs.groupBy, bucket: attrs.bucket, limit: CHART_GROUPS }
        : null,
    },
  };
}

/** Attributs du bloc d'après la fenêtre de réglage du widget. */
export function widgetChart(widget: Pick<Widget, 'title' | 'view' | 'query'>): DatabaseChartAttrs {
  const { query } = widget;
  return readChart({
    pageId: query?.pageId,
    viewId: query?.viewId,
    title: widget.title,
    chart: (widget.view as { chart?: unknown }).chart,
    op: query?.aggregate?.op,
    propertyId: query?.aggregate?.propertyId,
    groupBy: query?.groupBy?.propertyId,
    bucket: query?.groupBy?.bucket,
  });
}

/**
 * Premier réglage d'une base : ses lignes comptées par sa première liste de choix, sinon par sa
 * première propriété qui s'y prête (une date : par mois). Le bloc montre aussitôt un graphique.
 */
export function defaultChart(pageId: string, properties: Property[]): DatabaseChartAttrs {
  const groupable = groupableProperties(properties);
  const group = groupable.find((p) => p.type === 'select') ?? groupable[0];
  return {
    ...EMPTY_CHART,
    pageId,
    groupBy: group?.id ?? null,
    bucket: group?.type === 'date' ? 'month' : null,
  };
}

/** Légende : le titre choisi, sinon ce que montre le graphique (« Nombre de lignes par … »). */
export function chartCaption(
  attrs: DatabaseChartAttrs,
  result: WidgetResult,
  t: (key: MessageKey, values?: Record<string, string | number>) => string,
): string {
  if (attrs.title) return attrs.title;
  return t('dashboard.embed.by', {
    measure: measureName(attrs.op, result, t),
    group: result.grouped?.name ?? '',
  });
}
