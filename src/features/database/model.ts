import type { RowPreview } from '@/lib/rowContent';
/**
 * Modèle d'une base de données (page de type `database`).
 * Tout est stocké dans le contenu JSON de la page : propriétés (colonnes),
 * lignes et vues (tableau, kanban, calendrier).
 */

export type TagColor =
  'gray' | 'brown' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'red';

export const TAG_COLORS: TagColor[] = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
];

export type PropertyType =
  | 'title'
  | 'text'
  | 'number'
  | 'select'
  | 'multiSelect'
  | 'date'
  | 'checkbox'
  | 'url'
  | 'email'
  | 'phone'
  | 'formula';

export interface SelectOption {
  id: string;
  name: string;
  color: TagColor;
  /** Une ligne dans cette option est considérée comme terminée (rappels, progression). */
  done?: boolean;
}

/** Délai du rappel avant la date : aucun, à l'heure, ou N minutes avant. */
export type ReminderOffset = 'none' | '0' | '5' | '15' | '60' | '1440';

export interface Property {
  id: string;
  name: string;
  type: PropertyType;
  /** Options des propriétés `select` et `multiSelect` (étiquettes, colonnes du kanban). */
  options?: SelectOption[];
  numberFormat?: 'number' | 'currency' | 'percent';
  /** Expression des propriétés `formula`, ex. `prop("Prix") * prop("Quantité")`. */
  formula?: string;
  /** Les dates incluent l'heure. */
  withTime?: boolean;
  reminder?: ReminderOffset;
}

/**
 * Valeur d'une cellule selon le type de propriété :
 * - title, text, url, email, phone : string
 * - number : number
 * - select : id d'option (string)
 * - multiSelect : ids d'options (string[])
 * - date : ISO local `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`
 * - checkbox : boolean
 * - formula : non stockée (calculée)
 */
export type CellValue = string | number | boolean | string[] | null;

export interface Row {
  id: string;
  cells: Record<string, CellValue>;
  /** Notes en texte des versions d'avant #163 : le moteur en fait le contenu riche de la ligne. */
  notes?: string;
  /**
   * Aperçu du contenu riche de la ligne (#163), calculé par le moteur : le contenu lui-même ne
   * voyage pas avec la base, la fiche le charge à son ouverture.
   */
  preview?: RowPreview | null;
  /** Contenu riche à enregistrer avec la ligne (copie d'une ligne seulement). */
  content?: unknown;
  createdAt: string;
  updatedAt: string;
}

export type ViewType = 'table' | 'board' | 'calendar' | 'timeline';

/** Échelle de la chronologie : un jour, une semaine ou un mois par graduation. */
export type TimelineScale = 'day' | 'week' | 'month';

export type FilterOperator =
  | 'contains'
  | 'equals'
  | 'notEquals'
  | 'greater'
  | 'less'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isChecked'
  | 'isNotChecked';

export interface Filter {
  id: string;
  propertyId: string;
  operator: FilterOperator;
  value?: string;
}

export interface Sort {
  propertyId: string;
  direction: 'asc' | 'desc';
}

export type AggregateKind =
  'none' | 'count' | 'filled' | 'sum' | 'average' | 'min' | 'max' | 'checked';

export interface View {
  id: string;
  name: string;
  type: ViewType;
  /** Propriété `select` qui définit les colonnes du kanban (ou les groupes de la chronologie). */
  groupBy?: string;
  /** Propriété `date` utilisée par le calendrier (début des tâches de la chronologie). */
  dateProperty?: string;
  /** Chronologie : propriété `date` de fin (incluse) ; sans elle, chaque tâche est un jalon. */
  endProperty?: string;
  /** Chronologie : propriété `number` d'avancement (pourcentage, ou nombre sur 100). */
  progressProperty?: string;
  /** Chronologie : échelle affichée. */
  scale?: TimelineScale;
  /** Calendrier : évènements Google Agenda en surimpression (lecture seule). */
  googleCalendar?: boolean;
  /** Propriétés masquées dans cette vue. */
  hidden?: string[];
  filters?: Filter[];
  sorts?: Sort[];
  /** Calcul affiché au pied de chaque colonne du tableau. */
  aggregates?: Record<string, AggregateKind>;
}

export interface DatabaseContent {
  properties: Property[];
  rows: Row[];
  views: View[];
  activeViewId?: string;
}
