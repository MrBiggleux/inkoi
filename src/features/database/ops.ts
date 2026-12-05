/**
 * Opérations pures sur une base de données : chaque fonction renvoie une
 * nouvelle copie (immutabilité, comme attendu par React).
 */
import { isError, parseLiteral, toNumber, type FormulaValue } from '@/lib/formula';
import type { PageCover } from '@/lib/types';
import { uid } from '@/lib/id';
import type {
  AggregateKind,
  CellValue,
  DatabaseContent,
  FileRef,
  Filter,
  FilterItem,
  FilterMode,
  Property,
  PropertyType,
  Row,
  SelectOption,
  TagColor,
  View,
} from './model';
import { isFilterGroup, TAG_COLORS } from './model';
import { localToday, period, resolveDate } from './relativeDates';
import { rowLookOf, withRowCover, withRowIcon } from './rowLook';
import { cellText, cellValue, compareNatural, titleProperty } from './values';
import { t, type MessageKey } from '@/i18n';
import { translatedLabels } from './labels';
import { foldedIncludes, foldQuery, foldText, isOnlySeparators, sortText } from '@/lib/fold';

const now = () => new Date().toISOString();

export const option = (name: string, color: TagColor, done = false): SelectOption => ({
  id: uid(),
  name,
  color,
  ...(done && { done }),
});

/** Options d'un statut neuf (« À faire », « En cours », « Terminé »), dans la langue courante. */
export const statusOptions = (): SelectOption[] => [
  option(t('database.defaults.todo'), 'gray'),
  option(t('database.defaults.inProgress'), 'blue'),
  option(t('database.defaults.done'), 'green', true),
];

/** Base par défaut : une liste de tâches avec statut, étiquettes et échéance. */
export function createDatabase(): DatabaseContent {
  const title: Property = { id: uid(), name: t('database.defaults.name'), type: 'title' };
  const status: Property = {
    id: uid(),
    name: t('database.defaults.status'),
    type: 'select',
    options: statusOptions(),
  };
  const tags: Property = {
    id: uid(),
    name: t('database.defaults.tags'),
    type: 'multiSelect',
    options: [],
  };
  const due: Property = {
    id: uid(),
    name: t('database.defaults.due'),
    type: 'date',
    reminder: 'none',
  };
  const views: View[] = [
    { id: uid(), name: t(VIEW_KEYS.table), type: 'table' },
    { id: uid(), name: t(VIEW_KEYS.board), type: 'board', groupBy: status.id },
    { id: uid(), name: t(VIEW_KEYS.calendar), type: 'calendar', dateProperty: due.id },
  ];
  return { properties: [title, status, tags, due], rows: [], views, activeViewId: views[0].id };
}

/** Garantit une structure exploitable (contenu vide, ancien ou importé). */
export function readDatabase(content: unknown): DatabaseContent {
  const db = content as Partial<DatabaseContent> | null;
  if (!db?.properties?.length) return createDatabase();
  const views = db.views?.length
    ? db.views
    : [{ id: uid(), name: t(VIEW_KEYS.table), type: 'table' as const }];
  return {
    properties: db.properties,
    rows: db.rows ?? [],
    views,
    activeViewId: db.activeViewId ?? views[0].id,
    // La mise en page de la fiche (D7.4) suit la base ; une valeur inconnue est filtrée à la lecture.
    ...(db.rowLayout ? { rowLayout: db.rowLayout } : {}),
  };
}

export function activeView(db: DatabaseContent): View {
  return db.views.find((v) => v.id === db.activeViewId) ?? db.views[0];
}

// --- Lignes ---------------------------------------------------------------------

export function addRow(
  db: DatabaseContent,
  cells: Record<string, CellValue> = {},
  index?: number,
): [DatabaseContent, Row] {
  const row: Row = { id: uid(), cells, createdAt: now(), updatedAt: now() };
  const rows = [...db.rows];
  rows.splice(index ?? rows.length, 0, row);
  return [{ ...db, rows }, row];
}

export function updateRow(
  db: DatabaseContent,
  rowId: string,
  patch: Partial<Pick<Row, 'cells' | 'preview'>>,
): DatabaseContent {
  return {
    ...db,
    rows: db.rows.map((r) =>
      r.id === rowId
        ? { ...r, ...patch, cells: { ...r.cells, ...patch.cells }, updatedAt: now() }
        : r,
    ),
  };
}

export const setCell = (db: DatabaseContent, rowId: string, propertyId: string, value: CellValue) =>
  updateRow(db, rowId, { cells: { [propertyId]: value } });

export const deleteRow = (db: DatabaseContent, rowId: string): DatabaseContent => ({
  ...db,
  rows: db.rows.filter((r) => r.id !== rowId),
});

/**
 * Copie une ligne juste après elle : cellules, icône, couverture et aperçu. Son contenu riche (#163)
 * est copié par l'appelant (`stageContent` de la vue).
 */
export function duplicateRow(db: DatabaseContent, rowId: string): DatabaseContent {
  const index = db.rows.findIndex((r) => r.id === rowId);
  if (index < 0) return db;
  const source = db.rows[index];
  const [next, created] = addRow(db, structuredClone(source.cells), index + 1);
  const kept = { ...rowLookOf(source), ...(source.preview ? { preview: source.preview } : {}) };
  if (!Object.keys(kept).length) return next;
  return { ...next, rows: next.rows.map((r) => (r.id === created.id ? { ...r, ...kept } : r)) };
}

/** Réécrit une ligne ; la base n'est pas copiée si la ligne ne change pas. */
export function changeRow(
  db: DatabaseContent,
  rowId: string,
  change: (row: Row) => Row,
): DatabaseContent {
  let changed = false;
  const rows = db.rows.map((r) => {
    if (r.id !== rowId) return r;
    const next = change(r);
    if (next === r) return r;
    changed = true;
    return { ...next, updatedAt: now() };
  });
  return changed ? { ...db, rows } : db;
}

/** Icône d'une ligne (ADR 0021) : un emoji ou une image en pièce jointe ; `null` la retire. */
export const setRowIcon = (db: DatabaseContent, rowId: string, icon: string | null) =>
  changeRow(db, rowId, (row) => withRowIcon(row, icon));

/** Couverture d'une ligne (ADR 0021), sous la forme d'une couverture de page ; `null` la retire. */
export const setRowCover = (db: DatabaseContent, rowId: string, cover: PageCover | null) =>
  changeRow(db, rowId, (row) => withRowCover(row, cover));

/** Aperçu d'une ligne mis à jour après l'enregistrement de son contenu (affichage seulement). */
export function setRowPreview(
  db: DatabaseContent,
  rowId: string,
  preview: Row['preview'],
): DatabaseContent {
  return { ...db, rows: db.rows.map((r) => (r.id === rowId ? { ...r, preview } : r)) };
}

/** Déplace une ligne avant `beforeId` (ou à la fin), en changeant éventuellement une cellule (kanban). */
/** Valeur d'une cellule à écrire en déplaçant une ligne. */
export interface CellChange {
  propertyId: string;
  value: CellValue;
}

export function moveRow(
  db: DatabaseContent,
  rowId: string,
  beforeId: string | null,
  change?: CellChange | CellChange[],
): DatabaseContent {
  const row = db.rows.find((r) => r.id === rowId);
  if (!row) return db;
  // Kanban groupé (#301) : une carte déposée change à la fois de colonne et de section.
  const changes = change ? (Array.isArray(change) ? change : [change]) : [];
  const moved = changes.length
    ? {
        ...row,
        cells: {
          ...row.cells,
          ...Object.fromEntries(changes.map((c) => [c.propertyId, c.value])),
        },
        updatedAt: now(),
      }
    : row;
  const rows = db.rows.filter((r) => r.id !== rowId);
  const index = beforeId ? rows.findIndex((r) => r.id === beforeId) : -1;
  rows.splice(index < 0 ? rows.length : index, 0, moved);
  return { ...db, rows };
}

// --- Propriétés -----------------------------------------------------------------

export const PROPERTY_KEYS: Record<PropertyType, MessageKey> = {
  title: 'database.propertyTypes.title',
  text: 'database.propertyTypes.text',
  number: 'database.propertyTypes.number',
  select: 'database.propertyTypes.select',
  multiSelect: 'database.propertyTypes.multiSelect',
  date: 'database.propertyTypes.date',
  checkbox: 'database.propertyTypes.checkbox',
  url: 'database.propertyTypes.url',
  email: 'database.propertyTypes.email',
  phone: 'database.propertyTypes.phone',
  formula: 'database.propertyTypes.formula',
  files: 'database.propertyTypes.files',
  relation: 'database.propertyTypes.relation',
  rollup: 'database.propertyTypes.rollup',
};

/** Noms des types de propriétés, dans la langue courante à chaque lecture. */
export const PROPERTY_LABELS: Record<PropertyType, string> = translatedLabels(PROPERTY_KEYS);

export function addProperty(
  db: DatabaseContent,
  type: PropertyType,
  name = t(PROPERTY_KEYS[type]),
  { relation, rollup }: Pick<Property, 'relation' | 'rollup'> = {},
): [DatabaseContent, Property] {
  const property: Property = {
    id: uid(),
    name: uniqueName(db, name),
    type,
    ...((type === 'select' || type === 'multiSelect') && { options: [] }),
    ...(type === 'number' && { numberFormat: 'number' as const }),
    ...(type === 'formula' && { formula: '' }),
    ...(type === 'date' && { reminder: 'none' as const }),
    ...(type === 'relation' && relation && { relation }),
    ...(type === 'rollup' && rollup && { rollup }),
  };
  return [{ ...db, properties: [...db.properties, property] }, property];
}

function uniqueName(db: DatabaseContent, name: string): string {
  const names = new Set(db.properties.map((p) => p.name));
  let candidate = name;
  for (let i = 2; names.has(candidate); i++) candidate = `${name} ${i}`;
  return candidate;
}

export function updateProperty(
  db: DatabaseContent,
  propertyId: string,
  patch: Partial<Property>,
): DatabaseContent {
  const before = db.properties.find((p) => p.id === propertyId);
  if (!before) return db;
  const after = { ...before, ...patch };
  let rows = db.rows;
  if (patch.type && patch.type !== before.type) {
    // Changement de type : on convertit les valeurs existantes au mieux.
    if ((after.type === 'select' || after.type === 'multiSelect') && !after.options)
      after.options = [];
    const converted = convertValues(db, before, after);
    after.options = converted.options;
    rows = converted.rows;
  }
  return { ...db, properties: db.properties.map((p) => (p.id === propertyId ? after : p)), rows };
}

function convertValues(
  db: DatabaseContent,
  before: Property,
  after: Property,
): { rows: Row[]; options?: SelectOption[] } {
  const options = [...(after.options ?? [])];
  const optionFor = (name: string) => {
    let found = options.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (!found) {
      found = option(name, TAG_COLORS[options.length % TAG_COLORS.length]);
      options.push(found);
    }
    return found.id;
  };
  const rows = db.rows.map((row) => {
    const text = cellText(db, row, before);
    let value: CellValue;
    switch (after.type) {
      case 'number': {
        const n = parseLiteral(text);
        value = typeof n === 'number' ? n : null;
        break;
      }
      case 'checkbox':
        value = ['✓', 'oui', 'vrai', 'true', '1', 'x'].includes(text.trim().toLowerCase());
        break;
      case 'select':
        value = text ? optionFor(text.split(',')[0].trim()) : null;
        break;
      case 'multiSelect':
        value = text
          ? text
              .split(',')
              .map((part) => optionFor(part.trim()))
              .filter(Boolean)
          : [];
        break;
      case 'date':
        value = /^\d{4}-\d{2}-\d{2}/.test(String(row.cells[before.id] ?? ''))
          ? String(row.cells[before.id])
          : null;
        break;
      case 'formula':
      case 'rollup':
        value = null;
        break;
      case 'relation':
        // Les lignes liées ne se devinent pas d'un texte : seule une relation reste une relation.
        value = before.type === 'relation' ? (row.cells[before.id] ?? []) : [];
        break;
      case 'files':
        // Les adresses d'un texte deviennent des fichiers ; le reste est abandonné.
        value = before.type === 'files' ? (row.cells[before.id] ?? []) : urlFiles(text);
        break;
      default:
        value = text || null;
    }
    return { ...row, cells: { ...row.cells, [before.id]: value } };
  });
  return {
    rows,
    options: after.type === 'select' || after.type === 'multiSelect' ? options : after.options,
  };
}

/**
 * Change la base liée d'une relation (#128 ; vide : la base elle-même) : les lignes liées d'avant n'ont plus de sens, elles
 * sont retirées, et les cumuls qui suivent cette relation reviennent au comptage.
 */
export function retargetRelation(
  db: DatabaseContent,
  propertyId: string,
  databaseId: string,
): DatabaseContent {
  const property = db.properties.find((p) => p.id === propertyId);
  if (!property || property.type !== 'relation') return db;
  if ((property.relation?.databaseId ?? '') === databaseId) return db;
  return {
    ...db,
    properties: db.properties.map((p) =>
      p.id === propertyId
        ? { ...p, relation: databaseId ? { databaseId } : {} }
        : p.type === 'rollup' && p.rollup?.relationId === propertyId
          ? { ...p, rollup: { relationId: propertyId, fn: 'count' as const } }
          : p,
    ),
    rows: db.rows.map((r) =>
      r.cells[propertyId] === undefined ? r : { ...r, cells: { ...r.cells, [propertyId]: [] } },
    ),
    views: db.views.map((v) => (v.dependency === propertyId ? { ...v, dependency: undefined } : v)),
  };
}

export function deleteProperty(db: DatabaseContent, propertyId: string): DatabaseContent {
  const property = db.properties.find((p) => p.id === propertyId);
  if (!property || property.type === 'title') return db;
  return {
    ...db,
    properties: db.properties.filter((p) => p.id !== propertyId),
    rows: db.rows.map((r) => {
      const { [propertyId]: _removed, ...cells } = r.cells;
      return { ...r, cells };
    }),
    views: db.views.map((v) => ({
      ...v,
      groupBy: v.groupBy === propertyId ? undefined : v.groupBy,
      dateProperty: v.dateProperty === propertyId ? undefined : v.dateProperty,
      dependency: v.dependency === propertyId ? undefined : v.dependency,
      filters: v.filters && filtersWithout(v.filters, propertyId),
      sorts: v.sorts?.filter((s) => s.propertyId !== propertyId),
    })),
  };
}

/** Filtres sans ceux d'une propriété supprimée (dans les groupes aussi). */
export function filtersWithout(items: FilterItem[], propertyId: string): FilterItem[] {
  return items.flatMap<FilterItem>((item) =>
    isFilterGroup(item)
      ? [{ ...item, filters: filtersWithout(item.filters, propertyId) }]
      : item.propertyId === propertyId
        ? []
        : [item],
  );
}

/** Nombre de filtres simples (groupes compris), pour le compteur de la barre d'outils. */
export function countFilters(items: FilterItem[] | undefined): number {
  return (items ?? []).reduce(
    (n, item) => n + (isFilterGroup(item) ? countFilters(item.filters) : 1),
    0,
  );
}

export function moveProperty(
  db: DatabaseContent,
  propertyId: string,
  offset: -1 | 1,
): DatabaseContent {
  const properties = [...db.properties];
  const index = properties.findIndex((p) => p.id === propertyId);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= properties.length) return db;
  [properties[index], properties[target]] = [properties[target], properties[index]];
  return { ...db, properties };
}

// --- Options (étiquettes, colonnes du kanban) -----------------------------------------

export function addOption(
  db: DatabaseContent,
  propertyId: string,
  name: string,
  color?: TagColor,
): [DatabaseContent, SelectOption] {
  const property = db.properties.find((p) => p.id === propertyId)!;
  const existing = property.options ?? [];
  const created = option(name, color ?? TAG_COLORS[(existing.length + 1) % TAG_COLORS.length]);
  return [updateProperty(db, propertyId, { options: [...existing, created] }), created];
}

export function updateOption(
  db: DatabaseContent,
  propertyId: string,
  optionId: string,
  patch: Partial<SelectOption>,
): DatabaseContent {
  const property = db.properties.find((p) => p.id === propertyId)!;
  return updateProperty(db, propertyId, {
    options: property.options?.map((o) => (o.id === optionId ? { ...o, ...patch } : o)),
  });
}

export function deleteOption(
  db: DatabaseContent,
  propertyId: string,
  optionId: string,
): DatabaseContent {
  const property = db.properties.find((p) => p.id === propertyId)!;
  const updated = updateProperty(db, propertyId, {
    options: property.options?.filter((o) => o.id !== optionId),
  });
  return {
    ...updated,
    rows: updated.rows.map((r) => {
      const value = r.cells[propertyId];
      if (value === optionId) return { ...r, cells: { ...r.cells, [propertyId]: null } };
      if (Array.isArray(value) && (value as string[]).includes(optionId)) {
        const kept = (value as string[]).filter((v) => v !== optionId);
        return { ...r, cells: { ...r.cells, [propertyId]: kept } };
      }
      return r;
    }),
  };
}

export function moveOption(
  db: DatabaseContent,
  propertyId: string,
  optionId: string,
  offset: -1 | 1,
): DatabaseContent {
  const property = db.properties.find((p) => p.id === propertyId)!;
  const options = [...(property.options ?? [])];
  const index = options.findIndex((o) => o.id === optionId);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= options.length) return db;
  [options[index], options[target]] = [options[target], options[index]];
  return updateProperty(db, propertyId, { options });
}

// --- Vues -------------------------------------------------------------------------

export function updateView(
  db: DatabaseContent,
  viewId: string,
  patch: Partial<View>,
): DatabaseContent {
  return { ...db, views: db.views.map((v) => (v.id === viewId ? { ...v, ...patch } : v)) };
}

/** Noms des types de vues (et nom par défaut d'une nouvelle vue). */
export const VIEW_KEYS: Record<View['type'], MessageKey> = {
  table: 'database.views.table',
  board: 'database.views.board',
  calendar: 'database.views.calendar',
  timeline: 'database.views.timeline',
  gallery: 'database.views.gallery',
  list: 'database.views.list',
  blog: 'database.views.blog',
  form: 'database.views.form',
};

export function addView(db: DatabaseContent, type: View['type']): DatabaseContent {
  const dates = db.properties.filter((p) => p.type === 'date');
  const view: View = {
    id: uid(),
    // Nom dans la langue de l'interface au moment de la création (modifiable ensuite).
    name: t(VIEW_KEYS[type]),
    type,
    ...(type === 'board' && { groupBy: db.properties.find((p) => p.type === 'select')?.id }),
    ...(type === 'calendar' && { dateProperty: dates[0]?.id }),
    ...(type === 'timeline' && timelineDefaults(db)),
    ...(type === 'blog' && { dateProperty: dates[0]?.id }),
  };
  return { ...db, views: [...db.views, view], activeViewId: view.id };
}

/**
 * Propriétés d'une nouvelle chronologie : début et fin repérés par leur nom (« Début », « Fin »,
 * « Start », « End »…), sinon les deux premières dates ; avancement : un nombre en pourcentage.
 */
export function timelineDefaults(db: DatabaseContent): Partial<View> {
  const dates = db.properties.filter((p) => p.type === 'date');
  const named = (pattern: RegExp) => dates.find((p) => pattern.test(sortText(p.name)));
  const start = named(/^(debut|start|pocetak|date de debut)/) ?? dates[0];
  // « Fin » avant une échéance, qui n'est la fin d'une tâche qu'à défaut.
  const end =
    named(/^(fin|end|kraj)/) ??
    named(/^(echeance|due|rok)/) ??
    dates.find((p) => p.id !== start?.id);
  const progress = db.properties.find((p) => p.type === 'number' && p.numberFormat === 'percent');
  return {
    dateProperty: start?.id,
    ...(end && end.id !== start?.id && { endProperty: end.id }),
    ...(progress && { progressProperty: progress.id }),
    scale: 'week',
  };
}

/** Déplace une vue à la position `index` (onglets glissés, « Déplacer à gauche / droite »). */
export function moveView(db: DatabaseContent, viewId: string, index: number): DatabaseContent {
  const from = db.views.findIndex((v) => v.id === viewId);
  const to = Math.max(0, Math.min(db.views.length - 1, index));
  if (from < 0 || from === to) return db;
  const views = [...db.views];
  const [view] = views.splice(from, 1);
  views.splice(to, 0, view);
  return { ...db, views };
}

/** Copie d'une vue (filtres, tris, groupes, réglages), juste après elle, et ouverte. */
export function duplicateView(db: DatabaseContent, viewId: string): DatabaseContent {
  const index = db.views.findIndex((v) => v.id === viewId);
  if (index < 0) return db;
  const source = db.views[index];
  const copy: View = {
    ...structuredClone(source),
    id: uid(),
    name: t('database.toolbar.viewCopy', { name: source.name }),
  };
  const views = [...db.views];
  views.splice(index + 1, 0, copy);
  return { ...db, views, activeViewId: copy.id };
}

export function deleteView(db: DatabaseContent, viewId: string): DatabaseContent {
  if (db.views.length <= 1) return db;
  const views = db.views.filter((v) => v.id !== viewId);
  return { ...db, views, activeViewId: db.activeViewId === viewId ? views[0].id : db.activeViewId };
}

function matchesFilter(db: DatabaseContent, row: Row, filter: Filter, today: string): boolean {
  const property = db.properties.find((p) => p.id === filter.propertyId);
  if (!property) return true;
  const raw = cellValue(db, row, property);
  // Ce qui cherche passe par la règle commune du repli (#520 : « coeur » trouve « Cœur »), comme
  // `matches` dans le cœur ; le tri garde `sortText` : l'ordre affiché ne change pas.
  // Une valeur faite de séparateurs seuls (« - », une apostrophe, une espace) se compare telle
  // qu'elle est tapée : repliée, elle vaudrait une espace, que porte tout texte de deux mots.
  const typed = filter.value ?? '';
  const literal = isOnlySeparators(typed);
  const text = literal ? cellText(db, row, property) : foldText(cellText(db, row, property));
  const expected = literal ? typed : foldText(typed);
  const empty = raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
  // Jour d'une date (sans l'heure) et borne résolue (date ISO ou date relative).
  const day = () => String(raw).slice(0, 10);
  const bound = () => resolveDate(filter.value ?? '', today);
  switch (filter.operator) {
    case 'onOrAfter':
      return !empty && day() >= bound();
    case 'onOrBefore':
      return !empty && day() <= bound();
    case 'sameDay':
      return !empty && day() === bound();
    case 'within': {
      const range = period(filter.value ?? '', today);
      return !empty && !!range && day() >= range[0] && day() <= range[1];
    }
    case 'contains':
      return text.includes(expected);
    case 'notContains':
      return !text.includes(expected);
    case 'equals':
      return text === expected;
    case 'notEquals':
      return text !== expected;
    case 'atLeast':
    case 'atMost': {
      if (empty) return false;
      const a = toNumber(raw as FormulaValue);
      const b = toNumber(parseLiteral(filter.value ?? ''));
      if (isError(a) || isError(b)) return false;
      return filter.operator === 'atLeast' ? a >= b : a <= b;
    }
    case 'greater':
    case 'less': {
      if (empty) return false;
      if (property.type === 'date') {
        const value = String(raw);
        return filter.operator === 'greater' ? value > bound() : value < bound();
      }
      const a = toNumber(raw as FormulaValue);
      const b = toNumber(parseLiteral(filter.value ?? ''));
      if (isError(a) || isError(b)) return false;
      return filter.operator === 'greater' ? a > b : a < b;
    }
    case 'isEmpty':
      return empty;
    case 'isNotEmpty':
      return !empty;
    case 'isChecked':
      return raw === true;
    case 'isNotChecked':
      return raw !== true;
  }
}

type SortKey =
  | { kind: 'empty' }
  | { kind: 'index' | 'number'; n: number }
  | { kind: 'bool'; b: boolean }
  | { kind: 'text'; s: string };

/**
 * Clé de tri d'une cellule, calculée une fois par ligne (et non à chaque comparaison) : options
 * dans leur ordre, nombres, booléens, dates par leur valeur ISO (ordre chronologique), le reste
 * par son texte affiché, comparé « naturellement ». Miroir de `sort_key` (inkoi-core,
 * `database.rs`), vérifié par la suite de cas partagée (#97).
 */
function sortKey(db: DatabaseContent, row: Row, property: Property): SortKey {
  const value = cellValue(db, row, property);
  if (value === null || value === undefined || value === '') return { kind: 'empty' };
  if (property.type === 'select')
    return { kind: 'index', n: property.options?.findIndex((o) => o.id === value) ?? -1 };
  if (property.type === 'number' && typeof value !== 'number') return { kind: 'text', s: '' };
  if (property.type === 'date' && typeof value === 'string') return { kind: 'text', s: value };
  if (typeof value === 'number') return { kind: 'number', n: value };
  if (typeof value === 'boolean') return { kind: 'bool', b: value };
  return { kind: 'text', s: sortText(cellText(db, row, property)) };
}

function compareKeys(a: SortKey, b: SortKey): number {
  if (a.kind === 'text' && b.kind === 'text') return compareNatural(a.s, b.s);
  if (a.kind === 'bool' && b.kind === 'bool') return Number(a.b) - Number(b.b);
  if ((a.kind === 'number' || a.kind === 'index') && a.kind === b.kind) return a.n - b.n;
  return 0;
}

/** Filtre ou groupe (« et » / « ou », imbriqués) ; miroir de `Compiled::test` du cœur. */
function matchesItems(
  db: DatabaseContent,
  row: Row,
  items: FilterItem[],
  mode: FilterMode,
  today: string,
): boolean {
  const test = (item: FilterItem) =>
    isFilterGroup(item)
      ? matchesItems(db, row, item.filters, item.mode, today)
      : matchesFilter(db, row, item, today);
  return mode === 'or' ? items.length === 0 || items.some(test) : items.every(test);
}

/**
 * Lignes visibles d'une vue : filtres, recherche plein texte et tris appliqués. `today` : jour de
 * référence des dates relatives (par défaut, celui de l'appareil).
 */
export function visibleRows(
  db: DatabaseContent,
  view: View,
  search = '',
  today = localToday(),
): Row[] {
  // Même règle que les filtres : des séparateurs seuls (« - ») se cherchent tels quels.
  const typed = search.trim();
  const literal = isOnlySeparators(typed);
  const query = literal ? typed : foldQuery(search);
  const has = (text: string) => (literal ? text.includes(query) : foldedIncludes(text, query));
  const filters = view.filters ?? [];
  let rows = filters.length
    ? db.rows.filter((row) => matchesItems(db, row, filters, view.filterMode ?? 'and', today))
    : db.rows;
  if (query) {
    rows = rows.filter(
      (row) =>
        db.properties.some((p) => has(cellText(db, row, p))) ||
        has(row.preview?.text ?? row.notes ?? ''),
    );
  }
  const sorts = (view.sorts ?? []).flatMap((s) => {
    const property = db.properties.find((p) => p.id === s.propertyId);
    return property ? [{ property, direction: s.direction === 'asc' ? 1 : -1 }] : [];
  });
  if (sorts.length) {
    // Astuce React (et JS) : trier des clés calculées d'avance plutôt que recalculer le texte
    // affiché à chaque comparaison (n log n fois) : 20 000 lignes passent de secondes à
    // quelques millisecondes.
    const keyed = rows.map((row) => ({
      row,
      keys: sorts.map((s) => sortKey(db, row, s.property)),
    }));
    keyed.sort((a, b) => {
      for (let i = 0; i < sorts.length; i++) {
        const [ka, kb] = [a.keys[i], b.keys[i]];
        // Vides en dernier, quel que soit le sens.
        if (ka.kind === 'empty' || kb.kind === 'empty') {
          if (ka.kind === kb.kind) continue;
          return ka.kind === 'empty' ? 1 : -1;
        }
        const result = compareKeys(ka, kb) * sorts[i].direction;
        if (result) return result;
      }
      return 0;
    });
    rows = keyed.map((k) => k.row);
  }
  return rows;
}

/** Colonnes du kanban : une par option, plus « Sans valeur » en tête. */
export function groupRows(
  rows: Row[],
  property: Property,
): { option: SelectOption | null; rows: Row[] }[] {
  const options = property.options ?? [];
  const known = new Set(options.map((o) => o.id));
  return [
    { option: null, rows: rows.filter((r) => !known.has(String(r.cells[property.id] ?? ''))) },
    ...options.map((o) => ({ option: o, rows: rows.filter((r) => r.cells[property.id] === o.id) })),
  ];
}

export const AGGREGATE_KEYS: Record<AggregateKind, MessageKey> = {
  none: 'database.aggregates.none',
  count: 'database.aggregates.count',
  filled: 'database.aggregates.filled',
  sum: 'database.aggregates.sum',
  average: 'database.aggregates.average',
  min: 'database.aggregates.min',
  max: 'database.aggregates.max',
  checked: 'database.aggregates.checked',
};

/** Noms des agrégats, dans la langue courante à chaque lecture. */
export const AGGREGATE_LABELS: Record<AggregateKind, string> = translatedLabels(AGGREGATE_KEYS);

export function aggregatesFor(property: Property): AggregateKind[] {
  if (property.type === 'number' || property.type === 'formula' || property.type === 'rollup')
    return ['none', 'count', 'sum', 'average', 'min', 'max'];
  if (property.type === 'checkbox') return ['none', 'count', 'checked'];
  return ['none', 'count', 'filled'];
}

export function aggregate(
  db: DatabaseContent,
  rows: Row[],
  property: Property,
  kind: AggregateKind,
): number | null {
  if (kind === 'none') return null;
  if (kind === 'count') return rows.length;
  const values = rows.map((r) => cellValue(db, r, property));
  if (kind === 'filled')
    return values.filter((v) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)).length;
  if (kind === 'checked') return values.filter((v) => v === true).length;
  const numbers = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (!numbers.length) return null;
  switch (kind) {
    case 'sum':
      return numbers.reduce((a, b) => a + b, 0);
    case 'average':
      return numbers.reduce((a, b) => a + b, 0) / numbers.length;
    case 'min':
      return Math.min(...numbers);
    case 'max':
      return Math.max(...numbers);
  }
}

// --- Import CSV --------------------------------------------------------------------

/** Analyse un CSV (séparateur `;` ou `,` détecté, guillemets RFC 4180). */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const separator =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === separator) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/** Crée une base à partir d'un CSV : la première ligne donne les noms des colonnes, tout en texte. */
export function databaseFromCsv(text: string): DatabaseContent {
  const [header = [], ...lines] = parseCsv(text);
  const properties: Property[] = header.map((name, index) => ({
    id: uid(),
    name: name.trim() || t('database.defaults.columnNumber', { n: String(index + 1) }),
    type: index === 0 ? 'title' : 'text',
  }));
  if (!properties.length) return createDatabase();
  let db: DatabaseContent = {
    properties,
    rows: [],
    views: [{ id: uid(), name: t(VIEW_KEYS.table), type: 'table' }],
  };
  db.activeViewId = db.views[0].id;
  for (const line of lines) {
    db = addRow(
      db,
      Object.fromEntries(properties.map((p, i) => [p.id, line[i]?.trim() || null])),
    )[0];
  }
  // Colonnes entièrement numériques → type Nombre.
  for (const property of properties.slice(1)) {
    const values = db.rows.map((r) => r.cells[property.id]).filter((v) => v !== null);
    if (values.length && values.every((v) => typeof parseLiteral(String(v)) === 'number')) {
      db = updateProperty(db, property.id, { type: 'number' });
    }
  }
  return db;
}

export { titleProperty };

/** Ajoute les lignes d'un CSV : colonnes associées par nom, colonnes inconnues créées en texte. */
export function importCsvInto(db: DatabaseContent, text: string): [DatabaseContent, number] {
  const [header = [], ...lines] = parseCsv(text);
  let next = db;
  const columns = header.map((name) => {
    const clean = name.trim();
    const existing = next.properties.find((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    let created: Property;
    [next, created] = addProperty(next, 'text', clean || t('database.defaults.column'));
    return created;
  });
  for (const line of lines) {
    const cells: Record<string, CellValue> = {};
    columns.forEach((property, i) => {
      const raw = line[i]?.trim() ?? '';
      if (!raw || ['formula', 'rollup', 'relation'].includes(property.type)) return;
      cells[property.id] = csvValue(
        property,
        raw,
        (name) => {
          let created: SelectOption;
          [next, created] = addOption(next, property.id, name);
          return created.id;
        },
        next,
      );
    });
    next = addRow(next, cells)[0];
  }
  return [next, lines.length];
}

function csvValue(
  property: Property,
  raw: string,
  createOption: (name: string) => string,
  db: DatabaseContent,
): CellValue {
  const optionId = (name: string) =>
    db.properties
      .find((p) => p.id === property.id)
      ?.options?.find((o) => o.name.toLowerCase() === name.toLowerCase())?.id ?? createOption(name);
  switch (property.type) {
    case 'number': {
      const n = parseLiteral(raw);
      return typeof n === 'number' ? n : null;
    }
    case 'checkbox':
      return ['✓', 'oui', 'vrai', 'true', '1', 'x'].includes(raw.toLowerCase());
    case 'select':
      return optionId(raw);
    case 'multiSelect':
      return raw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .map(optionId);
    case 'files':
      return urlFiles(raw);
    default:
      return raw;
  }
}

/** Adresses `https:` d'un texte (séparées par des virgules ou des espaces) → fichiers. */
export function urlFiles(text: string): FileRef[] {
  return text
    .split(/[\s,]+/)
    .filter((part) => /^https:\/\/\S+$/i.test(part))
    .map((ref) => ({ ref, name: urlName(ref) }));
}

function urlName(url: string): string {
  const last = url.split(/[?#]/)[0].split('/').pop() || url;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}
