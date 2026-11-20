import { t } from '@/i18n';
import type {
  CellValue,
  DatabaseContent,
  Property,
  PropertyType,
  Row,
  SelectOption,
} from './model';
import { cellText, compareNatural } from './values';

/**
 * Groupes d'une vue (colonnes et sections du kanban, groupes de la galerie et de la liste), sur
 * toute propriété qui s'y prête, comme dans Notion : sélection, étiquettes (une ligne dans chacun
 * de ses groupes), case à cocher, texte, lien, e-mail, téléphone, nombre.
 *
 * Chaque groupe garde la forme d'une option (`SelectOption`) pour l'affichage : les vraies options
 * pour une sélection ou des étiquettes, des options calculées sinon, dont l'identifiant porte la
 * valeur (`groupValue` la relit pour une carte créée ou déposée dans le groupe).
 */
export const GROUPABLE_TYPES: PropertyType[] = [
  'select',
  'multiSelect',
  'checkbox',
  'title',
  'text',
  'url',
  'email',
  'phone',
  'number',
];

export const isGroupable = (property: Property) => GROUPABLE_TYPES.includes(property.type);

/** Les groupes sont-ils les vraies options de la propriété (renommables, colorables) ? */
export const hasOptions = (property: Property) =>
  property.type === 'select' || property.type === 'multiSelect';

export interface RowGroup {
  /** `null` : le groupe des lignes sans valeur (« Sans … »). */
  option: SelectOption | null;
  rows: Row[];
}

const TEXT_PREFIX = 'v~';
const NUMBER_PREFIX = 'n~';

/** Valeur de la propriété pour une ligne posée dans le groupe `optionId` (`null` : sans valeur). */
export function groupValue(property: Property, optionId: string | null): CellValue {
  if (property.type === 'checkbox') return optionId === 'true';
  if (optionId === null) return property.type === 'multiSelect' ? [] : null;
  if (property.type === 'multiSelect') return [optionId];
  if (optionId.startsWith(TEXT_PREFIX)) return decodeURIComponent(optionId.slice(2));
  if (optionId.startsWith(NUMBER_PREFIX)) return Number(decodeURIComponent(optionId.slice(2)));
  return optionId;
}

/**
 * Nouvelle valeur d'une ligne déplacée du groupe `from` vers le groupe `to` : pour des étiquettes,
 * celle du groupe quitté est remplacée par celle du groupe rejoint (les autres restent).
 */
export function movedValue(
  property: Property,
  current: CellValue | undefined,
  from: string | null,
  to: string | null,
): CellValue {
  if (property.type !== 'multiSelect') return groupValue(property, to);
  const tags = Array.isArray(current) ? current.map(String) : [];
  const kept = tags.filter((id) => id !== from);
  return to && !kept.includes(to) ? [...kept, to] : kept;
}

/** Identifiants des groupes d'une ligne (plusieurs pour des étiquettes ; `null` : sans valeur). */
export function groupIdsOf(property: Property, row: Row, known: Set<string>): (string | null)[] {
  const raw = row.cells[property.id];
  switch (property.type) {
    case 'multiSelect': {
      const ids = (Array.isArray(raw) ? raw : []).map(String).filter((id) => known.has(id));
      return ids.length ? ids : [null];
    }
    case 'checkbox':
      return [raw === true ? 'true' : 'false'];
    case 'number':
      return typeof raw === 'number'
        ? [`${NUMBER_PREFIX}${encodeURIComponent(String(raw))}`]
        : [null];
    case 'select': {
      const id = String(raw ?? '');
      return [known.has(id) ? id : null];
    }
    default: {
      const text = typeof raw === 'string' ? raw.trim() : '';
      return [text ? `${TEXT_PREFIX}${encodeURIComponent(text)}` : null];
    }
  }
}

/**
 * Groupes d'une propriété, le groupe « sans valeur » en premier (même forme que l'ancien
 * `groupRows`) : options dans leur ordre ; coché, non coché ; textes et nombres dans l'ordre
 * naturel. Un seul passage sur les lignes.
 */
export function groupsOf(db: DatabaseContent, rows: Row[], property: Property): RowGroup[] {
  let options: SelectOption[];
  if (hasOptions(property)) options = property.options ?? [];
  else if (property.type === 'checkbox')
    options = [
      { id: 'true', name: t('database.groups.checked'), color: 'green' },
      { id: 'false', name: t('database.groups.unchecked'), color: 'gray' },
    ];
  else {
    // Valeurs distinctes, affichées comme dans les cellules (nombres selon la langue).
    const seen = new Map<string, string>();
    for (const row of rows) {
      const [id] = groupIdsOf(property, row, new Set());
      if (id && !seen.has(id)) seen.set(id, cellText(db, row, property));
    }
    const ordered = [...seen].sort(([a, x], [b, y]) =>
      property.type === 'number'
        ? Number(decodeURIComponent(a.slice(2))) - Number(decodeURIComponent(b.slice(2)))
        : compareNatural(x.toLowerCase(), y.toLowerCase()),
    );
    options = ordered.map(([id, name]) => ({ id, name, color: 'gray' }));
  }
  const known = new Set(options.map((o) => o.id));
  const groups = new Map<string | null, Row[]>([
    [null, []],
    ...options.map((o) => [o.id, []] as [string, Row[]]),
  ]);
  for (const row of rows)
    for (const id of groupIdsOf(property, row, known)) groups.get(id)?.push(row);
  return [
    { option: null, rows: groups.get(null) ?? [] },
    ...options.map((option) => ({ option, rows: groups.get(option.id) ?? [] })),
  ];
}
