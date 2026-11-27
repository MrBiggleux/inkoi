import type { LinkRole } from '@/features/project/model';
import { emptyNotebook } from '@/lib/notebook';
/**
 * Petits constructeurs pour écrire les modèles de façon lisible :
 * propriétés et options désignées par leur nom, dates relatives à aujourd'hui.
 */
import type {
  CellValue,
  DatabaseContent,
  Property,
  PropertyType,
  ReminderOffset,
  Row,
  TagColor,
  View,
} from '@/features/database/model';
import type {
  ChartSpec,
  ConditionalRule,
  SheetCell,
  SheetContent,
} from '@/features/spreadsheet/model';
import { toRef } from '@/lib/formula';
import { uid } from '@/lib/id';
import { isoDate, isoDateTime } from '@/lib/time';
import type { NotebookContent, PageCover, PageKind, PaperColor, PaperStyle } from '@/lib/types';

/** Page produite par un modèle, avec ses éventuelles sous-pages. */
export interface TemplatePage {
  kind: PageKind;
  title: string;
  icon?: string;
  cover?: PageCover;
  content?: unknown;
  /** Description sous le titre (#287), en Markdown léger. */
  description?: string;
  /** Étiquettes de la page (`page_meta.tags`) : exemples de la démo. */
  tags?: string[];
  children?: TemplatePage[];
  /** Sous un projet (C2.4) : rôle de la page dans le projet, qui l'y rattache. */
  projectRole?: LinkRole;
  /** Apparence propre (`page_meta.appearance`) : rôle d'une partie de livre (L1.2)… */
  appearance?: Record<string, unknown>;
}

// --- Documents -------------------------------------------------------------------

type Node = Record<string, unknown>;
const text = (value: string, marks?: string[]): Node => ({
  type: 'text',
  text: value,
  ...(marks && { marks: marks.map((m) => ({ type: m })) }),
});

export const doc = (...content: Node[]): Node => ({ type: 'doc', content });
export const h = (level: 1 | 2 | 3, value: string): Node => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
export const p = (...parts: (string | Node)[]): Node => ({
  type: 'paragraph',
  content: parts
    .filter((part) => part !== '')
    .map((part) => (typeof part === 'string' ? text(part) : part)),
});
export const b = (value: string) => text(value, ['bold']);
export const i = (value: string) => text(value, ['italic']);
export const mark = (value: string) => text(value, ['highlight']);
/**
 * Paragraphe dont les mots de `terms` (première occurrence) sont marqués pour l'index du livre
 * (L1.7) ; un mot absent du texte est ignoré.
 */
export const indexed = (value: string, terms: string[]): Node => {
  const parts: (string | Node)[] = [];
  let rest = value;
  const found = terms
    .map((term) => term.trim())
    .filter(Boolean)
    .map((term) => ({ term, at: value.toLowerCase().indexOf(term.toLowerCase()) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at);
  let offset = 0;
  for (const { term, at } of found) {
    if (at < offset) continue;
    parts.push(rest.slice(0, at - offset));
    parts.push({
      type: 'text',
      text: value.slice(at, at + term.length),
      marks: [{ type: 'indexTerm', attrs: { entry: null, sub: null } }],
    });
    rest = value.slice(at + term.length);
    offset = at + term.length;
  }
  parts.push(rest);
  return p(...parts);
};
/** Note de bas de page (L1.1) : son texte est un attribut du nœud. */
export const footnote = (value: string): Node => ({
  type: 'footnote',
  attrs: { content: [text(value)] },
});
export const empty = (): Node => ({ type: 'paragraph' });
export const hr = (): Node => ({ type: 'horizontalRule' });
export const quote = (value: string): Node => ({ type: 'blockquote', content: [p(value)] });
export const calc = (expr: string): Node => ({ type: 'calc', attrs: { expr } });
export const bullets = (...items: string[]): Node => ({
  type: 'bulletList',
  content: items.map((item) => ({ type: 'listItem', content: [p(item)] })),
});
export const numbered = (...items: string[]): Node => ({
  type: 'orderedList',
  attrs: { start: 1 },
  content: items.map((item) => ({ type: 'listItem', content: [p(item)] })),
});
export const todos = (...items: (string | [string, boolean])[]): Node => ({
  type: 'taskList',
  content: items.map((item) => {
    const [label, checked] = typeof item === 'string' ? [item, false] : item;
    return { type: 'taskItem', attrs: { checked }, content: [p(label)] };
  }),
});

/**
 * Échéance écrite dans un texte (puce de date, `@`) : dans une tâche, elle l'envoie dans le
 * panneau Tâches (#98, #118).
 */
export const due = (date: string): Node => ({
  type: 'dateMention',
  attrs: { id: uid(), date, time: '', reminder: 'none', done: false },
});

/** Tâches datées : `[texte, date ou null, faite]`, la date en puce à la fin de la ligne. */
export const datedTodos = (...items: [string, string | null, boolean?][]): Node => ({
  type: 'taskList',
  content: items.map(([label, date, checked = false]) => ({
    type: 'taskItem',
    attrs: { checked },
    content: [date ? p(`${label} `, due(date)) : p(label)],
  })),
});

/** Colonnes (largeurs relatives) contenant chacune des blocs. */
export const columns = (widths: number[], ...cols: Node[][]): Node => ({
  type: 'columns',
  attrs: { widths },
  content: cols.map((content) => ({ type: 'column', content })),
});

/** Encadré (emoji et teinte d'étiquette). */
export const callout = (emoji: string, color: string, ...content: Node[]): Node => ({
  type: 'callout',
  attrs: { emoji, color },
  content,
});

// --- Dates relatives ---------------------------------------------------------------

/** Date à `offset` jours d'aujourd'hui, avec heure facultative (`"14:30"`). */
export function day(offset: number, time?: string): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  if (!time) return isoDate(d);
  const [hours, minutes] = time.split(':').map(Number);
  d.setHours(hours, minutes, 0, 0);
  return isoDateTime(d);
}

// --- Bases de données ----------------------------------------------------------------

export interface PropertySpec {
  name: string;
  type: PropertyType;
  /** Options : `"Nom:couleur"`, suffixe `!` pour une option « terminé ». */
  options?: string[];
  numberFormat?: Property['numberFormat'];
  formula?: string;
  withTime?: boolean;
  reminder?: ReminderOffset;
}

export interface ViewSpec {
  name: string;
  type: View['type'];
  /** Nom de la propriété de regroupement (kanban) ou de date (calendrier, début de la chronologie). */
  by?: string;
  /** Chronologie : fin, avancement et regroupement (noms des propriétés), échelle. */
  end?: string;
  progress?: string;
  group?: string;
  /** Kanban : sections repliables (nom d'une propriété `select`, #301). */
  sub?: string;
  scale?: View['scale'];
  hidden?: string[];
  sort?: [string, 'asc' | 'desc'];
  /** Chronologie : relation « dépend de » (nom de la propriété, #128). */
  dependency?: string;
}

/** Base de données à partir de noms lisibles : `{ Statut: "En cours", Étiquettes: ["Urgent"] }`. */
export function database(
  properties: PropertySpec[],
  rows: Record<string, CellValue>[],
  views: ViewSpec[],
): DatabaseContent {
  const props: Property[] = properties.map((spec) => ({
    id: uid(),
    name: spec.name,
    type: spec.type,
    ...(spec.options && {
      options: spec.options.map((o) => {
        const done = o.endsWith('!');
        const [name, color = 'gray'] = o.replace(/!$/, '').split(':');
        return { id: uid(), name, color: color as TagColor, ...(done && { done }) };
      }),
    }),
    ...(spec.numberFormat && { numberFormat: spec.numberFormat }),
    ...(spec.formula !== undefined && { formula: spec.formula }),
    ...(spec.withTime && { withTime: true }),
    ...(spec.type === 'date' && { reminder: spec.reminder ?? 'none' }),
    // Relation d'un modèle : vers la base elle-même (dépendances), sans identifiant de page.
    ...(spec.type === 'relation' && { relation: {} }),
  }));
  const byName = (name: string) => props.find((p) => p.name === name)!;
  const optionId = (property: Property, name: string) =>
    property.options?.find((o) => o.name === name)?.id ?? null;
  const now = new Date().toISOString();
  const dataRows: Row[] = rows.map((values) => ({
    id: uid(),
    createdAt: now,
    updatedAt: now,
    cells: Object.fromEntries(
      Object.entries(values).map(([name, value]) => {
        const property = byName(name);
        if (property.type === 'select') return [property.id, optionId(property, String(value))];
        if (property.type === 'multiSelect')
          return [
            property.id,
            (value as string[]).map((v) => optionId(property, v)).filter(Boolean) as string[],
          ];
        return [property.id, value];
      }),
    ),
  }));
  // Relations (#128) : les lignes liées sont données par leur titre, résolues une fois créées.
  const title = props.find((p) => p.type === 'title');
  const idOf = new Map(dataRows.map((r) => [String(title ? r.cells[title.id] : ''), r.id]));
  for (const row of dataRows)
    for (const property of props)
      if (property.type === 'relation' && Array.isArray(row.cells[property.id]))
        row.cells[property.id] = (row.cells[property.id] as string[]).flatMap(
          (name) => idOf.get(name) ?? [],
        );
  const dataViews: View[] = views.map((spec) => ({
    id: uid(),
    name: spec.name,
    type: spec.type,
    ...(spec.type === 'board' && spec.by && { groupBy: byName(spec.by).id }),
    ...((spec.type === 'calendar' || spec.type === 'timeline') &&
      spec.by && { dateProperty: byName(spec.by).id }),
    ...(spec.end && { endProperty: byName(spec.end).id }),
    ...(spec.progress && { progressProperty: byName(spec.progress).id }),
    ...(spec.group && { groupBy: byName(spec.group).id }),
    ...(spec.sub && { subGroupBy: byName(spec.sub).id }),
    ...(spec.scale && { scale: spec.scale }),
    ...(spec.hidden && { hidden: spec.hidden.map((n) => byName(n).id) }),
    ...(spec.sort && { sorts: [{ propertyId: byName(spec.sort[0]).id, direction: spec.sort[1] }] }),
    ...(spec.dependency && { dependency: byName(spec.dependency).id }),
  }));
  return { properties: props, rows: dataRows, views: dataViews, activeViewId: dataViews[0].id };
}

// --- Tableurs ---------------------------------------------------------------------------

/**
 * Feuille à partir d'un tableau 2D commençant en A1. `bold` liste les lignes
 * (index 0) en gras ; `formats` associe une colonne (lettre) à un format.
 */
export function sheet(
  grid: (string | number | null)[][],
  options: {
    bold?: number[];
    formats?: Record<string, SheetCell['format']>;
    charts?: Omit<ChartSpec, 'id'>[];
    widths?: Record<number, number>;
    /** Mise en forme conditionnelle (#20). */
    rules?: Omit<ConditionalRule, 'id'>[];
  } = {},
): SheetContent {
  const cells: Record<string, SheetCell> = {};
  grid.forEach((line, row) =>
    line.forEach((value, col) => {
      if (value === null || value === '') return;
      const ref = toRef(col, row);
      const letter = ref.replace(/\d+/g, '');
      cells[ref] = {
        v: String(value),
        ...(options.bold?.includes(row) && { bold: true }),
        ...(options.formats?.[letter] && row > 0 && { format: options.formats[letter] }),
      };
    }),
  );
  return {
    cells,
    rows: Math.max(20, grid.length + 10),
    cols: Math.max(10, ...grid.map((l) => l.length + 2)),
    colWidths: options.widths ?? {},
    charts: (options.charts ?? []).map((c) => ({ ...c, id: uid() })),
    ...(options.rules && { rules: options.rules.map((r) => ({ ...r, id: uid() })) }),
  };
}

// --- Carnets ------------------------------------------------------------------------------

/** Carnet d'une page vierge (#2), au papier choisi. */
export const notebook = (paper: PaperStyle, paperColor: PaperColor = 'cream'): NotebookContent =>
  emptyNotebook(paper, paperColor);
