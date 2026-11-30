import type { RowPreview } from '@/lib/rowContent';
import type { CoverHeight } from '@/lib/types';
/**
 * Modèle d'une base de données (page de type `database`).
 * Tout est stocké dans le contenu JSON de la page : propriétés (colonnes),
 * lignes et vues (tableau, kanban, calendrier, chronologie, galerie, liste, blog).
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
  | 'formula'
  | 'files'
  /** Lignes d'une base (une autre, ou celle-ci) : identifiants des lignes liées (#128). */
  | 'relation'
  /** Calcul sur les lignes liées par une relation (non stocké) (#128). */
  | 'rollup';

/** Calcul d'un cumul : nombre de lignes liées, ou somme, moyenne, min, max d'une propriété. */
export type RollupFn = 'count' | 'sum' | 'average' | 'min' | 'max';

export interface SelectOption {
  id: string;
  name: string;
  color: TagColor;
  /** Une ligne dans cette option est considérée comme terminée (rappels, progression). */
  done?: boolean;
}

/** Délai du rappel avant la date : aucun, à l'heure, ou N minutes avant. */
export type ReminderOffset = 'none' | '0' | '5' | '15' | '60' | '1440' | `at:${string}`;

export interface Property {
  id: string;
  name: string;
  type: PropertyType;
  /** Options des propriétés `select` et `multiSelect` (étiquettes, colonnes du kanban). */
  options?: SelectOption[];
  numberFormat?: 'number' | 'currency' | 'percent';
  /** Devise du format `currency` (code ISO 4217, euro par défaut). */
  currency?: string;
  /** Expression des propriétés `formula`, ex. `prop("Prix") * prop("Quantité")`. */
  formula?: string;
  /** Les dates incluent l'heure. */
  withTime?: boolean;
  reminder?: ReminderOffset;
  /**
   * Relation : base liée (identifiant de sa page). Absente ou vide : la base elle-même
   * (dépendances), ce qui survit à une copie, un import ou un modèle.
   */
  relation?: { databaseId?: string };
  /** Cumul : relation suivie, propriété cumulée de la base liée (absente : compter) et calcul. */
  rollup?: { relationId: string; propertyId?: string; fn: RollupFn };
}

/**
 * Valeur d'une cellule selon le type de propriété :
 * - title, text, url, email, phone : string
 * - number : number
 * - select : id d'option (string)
 * - multiSelect : ids d'options (string[])
 * - date : ISO local `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`
 * - checkbox : boolean
 * - files : fichiers (`FileRef[]`)
 * - relation : identifiants des lignes liées (string[])
 * - formula, rollup : non stockées (calculées)
 */
export type CellValue = string | number | boolean | string[] | FileRef[] | null;

/**
 * Fichier d'une propriété « Fichiers et médias » (#288) : pièce jointe d'Inkoi (identifiant) ou
 * adresse (`https:`, image `data:`), avec le nom affiché.
 */
export interface FileRef {
  ref: string;
  name: string;
  mime?: string;
}

/**
 * Couverture d'une ligne, à côté de son image (ADR 0021). Avec une image (`Row.cover`) : sa
 * position et la hauteur du bandeau. Sans image : un dégradé ou une couleur (`type`, `value`),
 * comme la couverture d'une page (`PageCover`).
 */
export interface RowCoverLook {
  type?: 'gradient' | 'color';
  /** Identifiant du dégradé, ou couleur. */
  value?: string;
  /** Position verticale de l'image, de 0 (haut) à 100 (bas). */
  y?: number;
  height?: CoverHeight;
  /**
   * Image venue du contenu de la ligne (« Mettre en couverture ») : ce qu'elle avait et qu'une
   * couverture n'a pas, gardé pour son retour dans le contenu (`rowImageMove.ts`). Suit la
   * couverture tant que son image ne change pas.
   */
  image?: CoverImageKeep;
}

/** Attributs d'un bloc image sans équivalent sur une couverture, gardés avec elle. */
export interface CoverImageKeep {
  alt?: string;
  title?: string;
  caption?: string;
  /** Largeur choisie, en % de la colonne. */
  width?: number;
  /** Hauteur / largeur de l'image d'origine (exports Word et PDF). */
  ratio?: number;
}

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
  /**
   * Icône de la ligne (ADR 0021) : un emoji, ou une image (pièce jointe, adresse `https:`). Une
   * image choisie ici est toujours une pièce jointe, jamais une `data:` (ADR 0020).
   */
  icon?: string | null;
  /**
   * Image de couverture de la ligne : pièce jointe ou adresse (#288). Toujours une chaîne : les
   * versions d'avant l'ADR 0021 la lisent telle quelle (cartes, photo d'une recette, livre de
   * recettes). Le reste de la couverture est dans `coverLook` ; se lit par `rowCover`.
   */
  cover?: string | null;
  /** Ce que la couverture ajoute à son image, ou ce qui la remplace (ADR 0021). */
  coverLook?: RowCoverLook | null;
  /** Contenu riche à enregistrer avec la ligne (copie d'une ligne seulement). */
  content?: unknown;
  createdAt: string;
  updatedAt: string;
}

export type ViewType =
  | 'table'
  | 'board'
  | 'calendar'
  | 'timeline'
  | 'gallery'
  | 'list'
  | 'blog'
  /** Formulaire de saisie d'une nouvelle ligne (repris de Notion). */
  | 'form';

/**
 * Image d'une carte (galerie, kanban, blog) : automatique (couverture de la ligne, puis première
 * image d'une propriété Fichiers, puis du contenu), aucune, contenu seul, ou une propriété.
 */
export type CardImageSource = 'auto' | 'none' | 'content' | 'property';

export interface CardOptions {
  image?: CardImageSource;
  /** Propriété `files` de l'image, pour la source `property`. */
  imageProperty?: string;
  /** Image recadrée (remplit le cadre) ou entière. */
  fit?: 'cover' | 'contain';
  size?: 'small' | 'medium' | 'large';
}

/** Échelle de la chronologie : un jour, une semaine ou un mois par graduation. */
export type TimelineScale = 'day' | 'week' | 'month';

export type FilterOperator =
  | 'contains'
  | 'notContains'
  | 'equals'
  | 'notEquals'
  | 'greater'
  | 'less'
  /** Nombres : au moins, au plus (bornes comprises). */
  | 'atLeast'
  | 'atMost'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isChecked'
  | 'isNotChecked'
  /** Dates (jour, heure ignorée) : valeur ISO ou relative (`relativeDates.ts`). */
  | 'onOrAfter'
  | 'onOrBefore'
  | 'sameDay'
  /** Dates : dans une période autour d'aujourd'hui (`pastWeek`, `thisWeek`…). */
  | 'within';

export interface Filter {
  id: string;
  propertyId: string;
  operator: FilterOperator;
  value?: string;
}

/** Tous les filtres (« et ») ou au moins un (« ou »). */
export type FilterMode = 'and' | 'or';

/** Groupe de filtres, imbriqué comme dans Notion. */
export interface FilterGroup {
  id: string;
  mode: FilterMode;
  filters: FilterItem[];
}

export type FilterItem = Filter | FilterGroup;

export const isFilterGroup = (item: FilterItem): item is FilterGroup => 'filters' in item;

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
  /** Kanban : seconde propriété `select` qui répartit les cartes en sections repliables (#301). */
  subGroupBy?: string;
  /** Propriété `date` utilisée par le calendrier (début des tâches de la chronologie). */
  dateProperty?: string;
  /** Chronologie : propriété `date` de fin (incluse) ; sans elle, chaque tâche est un jalon. */
  endProperty?: string;
  /** Chronologie : propriété `number` d'avancement (pourcentage, ou nombre sur 100). */
  progressProperty?: string;
  /** Chronologie : relation vers la même base qui donne les tâches précédentes (« dépend de »). */
  dependency?: string;
  /** Chronologie : échelle affichée. */
  scale?: TimelineScale;
  /** Calendrier : évènements Google Agenda en surimpression (lecture seule). */
  googleCalendar?: boolean;
  /** Propriétés masquées dans cette vue. */
  hidden?: string[];
  filters?: FilterItem[];
  /** Combinaison des filtres de premier niveau ; absent : « et ». */
  filterMode?: FilterMode;
  sorts?: Sort[];
  /** Calcul affiché au pied de chaque colonne du tableau. */
  aggregates?: Record<string, AggregateKind>;
  /** Galerie, kanban et blog : image et taille des cartes. */
  card?: CardOptions;
  /** Blog : propriété de texte du résumé. */
  descriptionProperty?: string;
  /** Groupes sans aucune ligne masqués (colonnes et sections du kanban, galerie, liste). */
  hideEmptyGroups?: boolean;
  /** Galerie et liste regroupées, sections du kanban : groupes repliés (identifiant d'option, `none` sans valeur). */
  collapsed?: string[];
}

/**
 * Mise en page de la fiche d'une ligne (D7.4) : `recipe` montre la photo en tête, le titre, des
 * pastilles (les propriétés de `chips`, dans l'ordre) et le contenu, les autres propriétés repliées.
 */
export interface RowLayout {
  type: 'recipe';
  chips?: string[];
}

export interface DatabaseContent {
  properties: Property[];
  rows: Row[];
  views: View[];
  activeViewId?: string;
  /** Fiche mise en page ; absente : la fiche ordinaire (propriétés puis contenu). */
  rowLayout?: RowLayout;
}
