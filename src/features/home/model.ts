import { bucketOf, type AgendaItem } from '@/features/database/agenda';
import { dayKey, journalEntries, readJournal, withJournal } from '@/features/journal/model';
import type { JiraIssue } from '@/lib/jira';
import type { PageMeta, PageSummary } from '@/lib/types';

/**
 * Accueil personnel (#88, maquette `a-light-accueil`) : quels widgets, dans quel ordre, et les
 * petits calculs qu'ils partagent. Logique pure, testée (`model.test.ts`) ; la vue est
 * `Home.tsx`.
 */

/**
 * Widgets proposés. « Il y a un an » (`onThisDay`) lit le journal (#110) ; les habitudes
 * viendront avec leur suivi.
 */
export const WIDGET_TYPES = [
  'today',
  'quote',
  'tasks',
  'recents',
  'pinned',
  'jira',
  'onThisDay',
  // Écriture du jour (L1.8).
  'writing',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/**
 * Taille d'un widget sur la grille de l'accueil : `w` colonnes (celles de la grille « bento »,
 * 250 px au moins chacune) et `h` rangées de 130 px. Deux rangées et leur gouttière font les
 * 280 px d'un widget d'avant le redimensionnement : un accueil existant garde son allure.
 */
export interface WidgetSize {
  w: number;
  h: number;
}

/** Largeur et hauteur au plus (la largeur est aussi bornée par les colonnes à l'écran). */
export const MAX_W = 4;
export const MAX_H = 6;

/**
 * Taille par défaut et taille minimale de chaque widget : sous la minimale, son contenu ne se
 * lit plus (la citation, la page du jour, l'étagère des récents ont besoin de deux rangées).
 * La page du jour est haute (quatre rangées), comme dans la maquette.
 */
export const WIDGET_SIZES: Record<WidgetType, { initial: WidgetSize; min: WidgetSize }> = {
  today: { initial: { w: 1, h: 4 }, min: { w: 1, h: 2 } },
  quote: { initial: { w: 1, h: 2 }, min: { w: 1, h: 2 } },
  tasks: { initial: { w: 1, h: 2 }, min: { w: 1, h: 2 } },
  recents: { initial: { w: 1, h: 2 }, min: { w: 1, h: 2 } },
  pinned: { initial: { w: 1, h: 2 }, min: { w: 1, h: 1 } },
  jira: { initial: { w: 1, h: 2 }, min: { w: 1, h: 2 } },
  onThisDay: { initial: { w: 1, h: 2 }, min: { w: 1, h: 2 } },
  writing: { initial: { w: 1, h: 2 }, min: { w: 1, h: 2 } },
};

/** Tailles choisies, par widget ; un widget absent a sa taille par défaut. */
export type WidgetSizes = Partial<Record<WidgetType, WidgetSize>>;

export interface HomeSettings {
  /** Accueil affiché au démarrage (sinon : la dernière page ouverte). */
  startup: boolean;
  /** Widgets affichés, dans l'ordre. */
  widgets: WidgetType[];
  /**
   * Tailles choisies (seulement celles qui diffèrent du défaut). Un réglage d'avant le
   * redimensionnement n'en a pas : chaque widget prend sa taille par défaut, celle d'alors.
   * Une version plus ancienne d'Inkoi ignore ce champ.
   */
  sizes: WidgetSizes;
}

export const DEFAULT_HOME: HomeSettings = {
  startup: true,
  widgets: ['today', 'quote', 'tasks', 'recents', 'pinned'],
  sizes: {},
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export const sameSize = (a: WidgetSize, b: WidgetSize) => a.w === b.w && a.h === b.h;

/** Taille ramenée entre la minimale du widget et le maximum de la grille, en cases entières. */
export function clampSize(type: WidgetType, size: WidgetSize): WidgetSize {
  const { min } = WIDGET_SIZES[type];
  return {
    w: clamp(Math.round(size.w), min.w, MAX_W),
    h: clamp(Math.round(size.h), min.h, MAX_H),
  };
}

/**
 * Taille enregistrée d'un widget, telle quelle (celle par défaut s'il n'en a pas). Elle peut
 * sortir des bornes d'aujourd'hui (réglage écrit par une version plus récente) : elle n'est
 * bornée qu'à l'affichage, jamais réécrite rabotée.
 */
export const storedSize = (sizes: WidgetSizes, type: WidgetType): WidgetSize =>
  sizes[type] ?? WIDGET_SIZES[type].initial;

/** Taille affichée d'un widget : l'enregistrée, bornée. */
export const sizeOf = (sizes: WidgetSizes, type: WidgetType): WidgetSize =>
  clampSize(type, storedSize(sizes, type));

/**
 * Tailles après en avoir changé une, retirée du réglage quand elle revient au défaut (le réglage
 * ne garde que les écarts). Rend le même objet si rien ne change. Les autres tailles restent
 * telles qu'elles étaient enregistrées.
 */
export function withSize(sizes: WidgetSizes, type: WidgetType, size: WidgetSize): WidgetSizes {
  if (sameSize(size, storedSize(sizes, type))) return sizes;
  const { [type]: _old, ...rest } = sizes;
  return sameSize(size, WIDGET_SIZES[type].initial)
    ? rest
    : { ...rest, [type]: { w: size.w, h: size.h } };
}

const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * Tailles lues telles quelles, sans les borner : seulement celles des widgets affichés (un widget
 * retiré perd sa taille, ajouté de nouveau il reprend celle par défaut), valeurs illisibles
 * ignorées.
 */
function readSizes(value: unknown, widgets: readonly WidgetType[]): WidgetSizes {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  let sizes: WidgetSizes = {};
  for (const [type, size] of Object.entries(value as Record<string, unknown>)) {
    if (!widgets.includes(type as WidgetType) || !size || typeof size !== 'object') continue;
    const { w, h } = size as Record<string, unknown>;
    if (isNumber(w) && isNumber(h)) sizes = withSize(sizes, type as WidgetType, { w, h });
  }
  return sizes;
}

/** Réglage lu tel quel : types inconnus et doublons retirés, défaut pour le reste. */
export function readHomeSettings(value: unknown): HomeSettings {
  const raw = (value ?? {}) as Partial<Record<keyof HomeSettings, unknown>>;
  const widgets = Array.isArray(raw.widgets)
    ? raw.widgets.filter(
        (w, i, all): w is WidgetType =>
          WIDGET_TYPES.includes(w as WidgetType) && all.indexOf(w) === i,
      )
    : DEFAULT_HOME.widgets;
  return {
    startup: typeof raw.startup === 'boolean' ? raw.startup : DEFAULT_HOME.startup,
    widgets,
    sizes: readSizes(raw.sizes, widgets),
  };
}

/** Tailles des seuls widgets affichés (ceux qui sont retirés perdent la leur). */
export const sizesOf = (sizes: WidgetSizes, widgets: readonly WidgetType[]): WidgetSizes =>
  Object.fromEntries(
    Object.entries(sizes).filter(([type]) => widgets.includes(type as WidgetType)),
  ) as WidgetSizes;

/** Largeur affichée : la taille choisie, sans dépasser les colonnes de la grille à l'écran. */
export const shownWidth = (size: WidgetSize, columns: number) =>
  Math.max(1, Math.min(size.w, columns));

/**
 * Nouvelle taille d'après la largeur et la hauteur visées à l'écran. Une dimension qui ne change
 * pas à l'écran garde celle qui était enregistrée : sur une grille plus étroite (deux colonnes),
 * agrandir en hauteur un widget de quatre colonnes ne le ramène pas à deux, et une taille venue
 * d'une version plus récente n'est pas rabotée.
 */
function resized(
  type: WidgetType,
  stored: WidgetSize,
  target: WidgetSize,
  columns: number,
): WidgetSize {
  const { min } = WIDGET_SIZES[type];
  const shown = clampSize(type, stored);
  const w = clamp(Math.round(target.w), min.w, Math.max(min.w, Math.min(columns, MAX_W)));
  const h = clamp(Math.round(target.h), min.h, MAX_H);
  return {
    w: w === shownWidth(shown, columns) ? stored.w : w,
    h: h === shown.h ? stored.h : h,
  };
}

/**
 * Taille visée pendant un geste sur la poignée : la taille de départ (en pixels) plus le
 * déplacement du pointeur, arrondie à la case la plus proche, bornée par la minimale du widget
 * et par les colonnes de la grille à l'écran.
 */
export function sizeFromDrag(
  type: WidgetType,
  stored: WidgetSize,
  start: { width: number; height: number },
  delta: { x: number; y: number },
  grid: { column: number; columns: number; row: number; columnGap: number; rowGap: number },
): WidgetSize {
  const w = (start.width + delta.x + grid.columnGap) / (grid.column + grid.columnGap);
  const h = (start.height + delta.y + grid.rowGap) / (grid.row + grid.rowGap);
  return resized(type, stored, { w, h }, grid.columns);
}

/** Touches de la taille au clavier (avec Maj), comme sur la page Tableau de bord. */
export const SIZE_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Un pas du clavier : flèches gauche et droite pour la largeur, haut et bas pour la hauteur.
 * `null` pour une autre touche.
 */
export function sizeFromKey(
  type: WidgetType,
  stored: WidgetSize,
  key: string,
  columns: number,
): WidgetSize | null {
  const delta = SIZE_KEYS[key];
  if (!delta) return null;
  const shown = clampSize(type, stored);
  return resized(
    type,
    stored,
    { w: shownWidth(shown, columns) + delta[0], h: shown.h + delta[1] },
    columns,
  );
}

/** Groupes du sélecteur de widgets, dans l'ordre affiché ; chaque widget est dans un seul. */
export const WIDGET_GROUPS = {
  journal: ['today', 'onThisDay', 'writing', 'quote'],
  work: ['tasks', 'jira'],
  pages: ['recents', 'pinned'],
} as const satisfies Record<string, readonly WidgetType[]>;
export type WidgetGroup = keyof typeof WIDGET_GROUPS;

/** Widgets que l'on peut encore ajouter, par groupe ; les groupes vides sont retirés. */
export const missingByGroup = (widgets: readonly WidgetType[]) =>
  (Object.entries(WIDGET_GROUPS) as [WidgetGroup, readonly WidgetType[]][])
    .map(([group, types]) => [group, types.filter((w) => !widgets.includes(w))] as const)
    .filter(([, types]) => types.length > 0);

/** Widgets que l'on peut encore ajouter, dans l'ordre du catalogue. */
export const missingWidgets = (widgets: readonly WidgetType[]) =>
  WIDGET_TYPES.filter((w) => !widgets.includes(w));

/** Déplace un widget d'une place (`-1` : avant, `1` : après) ; sans effet aux extrémités. */
export function moveWidget(widgets: readonly WidgetType[], type: WidgetType, step: -1 | 1) {
  const from = widgets.indexOf(type);
  const to = from + step;
  if (from < 0 || to < 0 || to >= widgets.length) return [...widgets];
  const next = [...widgets];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Moment de la journée pour la salutation. */
export function greetingOf(hour: number): 'night' | 'morning' | 'afternoon' | 'evening' {
  if (hour < 5) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

/** Date du jour au format `AAAA-MM-JJ`, à l'heure locale : celle du journal (#110). */
export { dayKey };

/** Numéro du jour dans l'année (1 à 366), pour tirer la citation du jour. */
export function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  return Math.floor((noon.getTime() - start.getTime()) / 86_400_000);
}

/** Citation du jour : la même toute la journée, une autre le lendemain. */
export const quoteIndex = (date: Date, count: number) => dayOfYear(date) % count;

/**
 * Date de journal d'une page (`page_meta.appearance.journal.date`, synchronisée avec elle) :
 * c'est ainsi que l'accueil retrouve la page du jour sur chaque appareil.
 */
export const journalDate = (appearance: unknown): string | null =>
  readJournal(appearance)?.date ?? null;

/** Apparence avec la date de journal posée (humeur et météo gardées). */
export const withJournalDate = (appearance: unknown, date: string): unknown =>
  withJournal(appearance, { date });

/** Page du jour : la page encore présente dont la date de journal est celle du jour. */
export function dailyPage(
  pages: readonly PageSummary[],
  metas: ReadonlyMap<string, PageMeta>,
  date: string,
): PageSummary | null {
  return journalEntries(pages, metas).get(date) ?? null;
}

/**
 * Tâches du jour : en retard, puis du jour, et celles du jour déjà cochées (barrées, elles
 * restent en place jusqu'au lendemain). Tickets Jira compris, en lecture seule.
 */
export function todayTasks(items: readonly AgendaItem[], now: Date): AgendaItem[] {
  const today = dayKey(now);
  const rank = (item: AgendaItem) => {
    if (item.done) return item.date.slice(0, 10) === today ? 2 : -1;
    const bucket = bucketOf(item, now);
    return bucket === 'overdue' ? 0 : bucket === 'today' ? 1 : -1;
  };
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .filter((e) => e.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.item.date.localeCompare(b.item.date))
    .map((e) => e.item);
}

/**
 * Tickets Jira qui me sont assignés, pour le widget : ceux qui ont une échéance d'abord (la plus
 * proche en tête, retards compris), puis les autres dans l'ordre reçu (modifiés récemment).
 */
export function assignedForHome(issues: readonly JiraIssue[]): JiraIssue[] {
  const due = (issue: JiraIssue) => issue.dueDate?.slice(0, 10) ?? null;
  return issues
    .map((issue, index) => ({ issue, index, due: due(issue) }))
    .sort((a, b) =>
      a.due && b.due
        ? a.due.localeCompare(b.due) || a.index - b.index
        : a.due
          ? -1
          : b.due
            ? 1
            : a.index - b.index,
    )
    .map((e) => e.issue);
}
