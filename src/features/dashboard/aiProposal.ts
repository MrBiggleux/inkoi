/**
 * Tableau de bord proposé par l'IA (C6.4) : ce qui est envoyé, la consigne et la lecture de la
 * réponse, sans React.
 *
 * - **Envoyé** : le nom de la base, le nom de la vue choisie, ses propriétés (nom, type,
 *   options des listes) et, seulement si l'utilisateur le demande, quelques lignes d'exemple.
 *   Jamais toute la base.
 * - **Reçu** : une liste de widgets en JSON, relue contre le schéma : propriété inconnue, calcul
 *   impossible ou type inconnu, le widget est écarté. Rien n'est créé : l'utilisateur coche ce
 *   qu'il garde.
 */
import type { Property } from '@/features/database/model';
import type { SummaryRow } from '@/lib/types';
import type { AggregateOp, Bucket, ChartKind, WidgetQuery, WidgetView } from './model';

/** Lignes d'exemple proposées (0 : aucune, le choix par défaut). */
export const SAMPLE_SIZES = [0, 5, 20] as const;

/** Widgets proposés au plus. */
export const MAX_PROPOSALS = 6;

/** Propriétés calculées par l'interface : ni regroupées ni agrégées par le cœur. */
const COMPUTED = new Set(['formula', 'relation', 'rollup']);

const TYPES = ['metric', 'chart', 'list', 'timeline', 'count'] as const;
type ProposalType = (typeof TYPES)[number];
const OPS: readonly AggregateOp[] = ['count', 'sum', 'avg', 'min', 'max'];
const BUCKETS: readonly Bucket[] = ['day', 'week', 'month', 'year'];
const CHARTS: readonly ChartKind[] = ['bar', 'line', 'area', 'donut'];

/** Taille d'un widget proposé, comme un widget ajouté à la main. */
const SIZES: Record<ProposalType, [number, number]> = {
  metric: [3, 2],
  chart: [6, 3],
  list: [6, 3],
  timeline: [4, 4],
  count: [3, 2],
};

/** Ce qui part chez le fournisseur : schéma de la base, et l'échantillon s'il est demandé. */
export interface ProposalInput {
  base: string;
  view: string | null;
  properties: Property[];
  /** Lignes d'exemple (texte affiché), vide par défaut. */
  sample: SummaryRow[];
  /** Ce que l'utilisateur veut suivre (facultatif). */
  wish: string;
}

/** Widget proposé, prêt à rejoindre le tableau (sans position : `addWidget` le place). */
export interface Proposal {
  title: string;
  reason: string;
  w: number;
  h: number;
  view: WidgetView;
  query: WidgetQuery;
}

/** Schéma lisible des propriétés : identifiant, nom, type, options d'une liste. */
export function schemaOf(properties: readonly Property[]) {
  return properties
    .filter((p) => p.type !== 'files')
    .map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      ...(p.options?.length ? { options: p.options.slice(0, 20).map((o) => o.name) } : {}),
      ...(COMPUTED.has(p.type) ? { computed: true } : {}),
    }));
}

/** Lignes d'exemple, réduites au texte affiché de chaque propriété (par nom). */
export function sampleOf(rows: readonly SummaryRow[], properties: readonly Property[]) {
  const names = new Map(properties.map((p) => [p.id, p.name]));
  return rows.map((row) => {
    const cells: Record<string, string> = { title: row.title };
    for (const [id, value] of Object.entries(row.cells)) {
      if (value) cells[names.get(id) ?? id] = value;
    }
    return cells;
  });
}

/** Consigne système : réponse en JSON seulement, dans la langue de l'utilisateur. */
export const PROPOSAL_SYSTEM =
  'Tu conçois des tableaux de bord pour une application de notes. Tu réponds uniquement par un objet JSON valide, sans texte autour ni bloc de code. Les titres et les raisons sont dans la langue demandée.';

/** Texte envoyé : montré tel quel à l'utilisateur avant l'envoi. */
export function proposalPrompt(input: ProposalInput, language: string): string {
  const lines = [
    `Propose de 3 à ${MAX_PROPOSALS} widgets utiles pour suivre la base « ${input.base} »${
      input.view ? ` (vue « ${input.view} »)` : ''
    }. Langue des titres et des raisons : ${language}.`,
  ];
  if (input.wish.trim()) lines.push(`Ce que l'utilisateur veut suivre : ${input.wish.trim()}`);
  lines.push(
    '',
    'Propriétés (id, nom, type ; « computed » : ne peut ni être regroupée ni additionnée) :',
    JSON.stringify(schemaOf(input.properties)),
  );
  if (input.sample.length)
    lines.push(
      '',
      `Exemple de ${input.sample.length} lignes :`,
      JSON.stringify(sampleOf(input.sample, input.properties)),
    );
  lines.push(
    '',
    'Réponds par {"widgets":[…]} où chaque widget a :',
    '- "type" : "count" (nombre de lignes), "metric" (un calcul), "chart" (un calcul par groupe), "list" (premières lignes) ou "timeline" (lignes datées) ;',
    '- "title" (court) et "reason" (une phrase : pourquoi ce widget) ;',
    '- metric, chart : "aggregate" {"op": "count" | "sum" | "avg" | "min" | "max", "property": id d\'une propriété number, sauf pour count} ;',
    '- chart : "groupBy" {"property": id, "bucket": "day" | "week" | "month" | "year" pour une date}, "chart" : "bar" | "line" | "area" | "donut" ;',
    '- list : "rows" {"limit": 1 à 20, "properties": [ids]}, "sort" {"property": id, "direction": "asc" | "desc"} facultatif ;',
    '- timeline : "date" : id d\'une propriété date.',
    "N'utilise que les ids donnés ci-dessus.",
  );
  return lines.join('\n');
}

/** Objet JSON d'une réponse : texte brut, entouré d'un bloc de code ou de phrases. */
export function jsonOf(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

const str = (value: unknown, max = 120) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/**
 * Widgets d'une réponse, relus contre le schéma de la base. Un widget dont une propriété
 * n'existe pas, ne convient pas (somme d'un texte, regroupement d'une formule) ou dont le type
 * est inconnu est écarté ; une forme de graphique inconnue devient des barres.
 */
export function readProposals(
  answer: unknown,
  properties: readonly Property[],
  pageId: string,
  viewId: string | null,
): Proposal[] {
  const list = (answer as { widgets?: unknown } | null)?.widgets;
  if (!Array.isArray(list)) return [];
  const byId = new Map(properties.map((p) => [p.id, p]));
  const prop = (id: unknown, ok: (p: Property) => boolean) => {
    const p = typeof id === 'string' ? byId.get(id) : undefined;
    return p && !COMPUTED.has(p.type) && ok(p) ? p : null;
  };
  const out: Proposal[] = [];
  for (const raw of list) {
    if (out.length >= MAX_PROPOSALS) break;
    if (!raw || typeof raw !== 'object') continue;
    const w = raw as Record<string, unknown>;
    const type = TYPES.find((t) => t === w.type);
    if (!type) continue;
    const base: WidgetQuery = { source: 'database', pageId, viewId };
    let query: WidgetQuery = base;
    let view: WidgetView = { type };

    if (type === 'metric' || type === 'chart') {
      const agg = (w.aggregate ?? {}) as Record<string, unknown>;
      const op = OPS.find((o) => o === agg.op) ?? 'count';
      const number = op === 'count' ? null : prop(agg.property, (p) => p.type === 'number');
      if (op !== 'count' && !number) continue;
      query = { ...query, aggregate: { op, propertyId: number?.id ?? null } };
    }
    if (type === 'chart') {
      const group = (w.groupBy ?? {}) as Record<string, unknown>;
      const by = prop(group.property, (p) => p.type !== 'title');
      if (!by) continue;
      const bucket =
        by.type === 'date' ? (BUCKETS.find((b) => b === group.bucket) ?? 'month') : null;
      query = { ...query, groupBy: { propertyId: by.id, bucket, limit: 12 } };
      view = { type: 'chart', chart: CHARTS.find((c) => c === w.chart) ?? 'bar' };
    }
    if (type === 'list') {
      const rows = (w.rows ?? {}) as Record<string, unknown>;
      const ids = (Array.isArray(rows.properties) ? rows.properties : [])
        .map((id) => prop(id, (p) => p.type !== 'title')?.id)
        .filter((id): id is string => !!id)
        .slice(0, 4);
      const limit = Math.min(20, Math.max(1, Math.round(Number(rows.limit)) || 8));
      const sort = (w.sort ?? null) as Record<string, unknown> | null;
      const sortBy = sort ? prop(sort.property, () => true) : null;
      query = {
        ...query,
        rows: { limit, propertyIds: ids },
        sorts: sortBy
          ? [{ propertyId: sortBy.id, direction: sort?.direction === 'desc' ? 'desc' : 'asc' }]
          : [],
      };
    }
    if (type === 'timeline') {
      const date = prop(w.date, (p) => p.type === 'date');
      if (!date) continue;
      query = {
        ...query,
        rows: { limit: 20, propertyIds: [date.id] },
        sorts: [{ propertyId: date.id, direction: 'asc' }],
      };
      view = { type: 'timeline', propertyId: date.id };
    }
    const [width, height] = SIZES[type];
    out.push({
      title: str(w.title, 60),
      reason: str(w.reason, 240),
      w: width,
      h: height,
      view,
      query,
    });
  }
  return out;
}
