import {
  LOOK_FAMILIES,
  LOOK_PRESETS,
  type LookFamily,
  type LookPreset,
  type MonthDay,
  type Season,
} from './model';

/**
 * Ordre de la galerie de styles pour une date (ADR 0019 §4) : les styles de saison passent en
 * tête quand leur période est en cours. Logique pure, testée (`gallery.test.ts`) : la date est
 * donnée par l'appelant, rien n'est lu de l'horloge ici.
 */

/** Jours cumulés avant chaque mois d'une année bissextile : le 29 février a son rang. */
const BEFORE = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const YEAR = 366;

/** Rang d'un jour dans l'année, de 0 à 365, le même que l'année soit bissextile ou non. */
const rank = ([month, day]: MonthDay) => BEFORE[month - 1] + day - 1;

/** Rang du jour d'une date, à l'heure locale : la fête commence à minuit chez l'utilisateur. */
const rankOf = (date: Date) => rank([date.getMonth() + 1, date.getDate()]);

/** Nombre de jours pour aller de `from` à `to` en avançant dans l'année (0 le jour même). */
const ahead = (from: number, to: number) => (to - from + YEAR) % YEAR;

/** La période est-elle en cours à cette date ? Bornes comprises ; elle peut passer le Nouvel An. */
export function inSeason(season: Season, date: Date): boolean {
  const from = rank(season.from);
  return ahead(from, rankOf(date)) <= ahead(from, rank(season.to));
}

/** Durée d'une période, en jours : entre deux styles du moment, le plus bref est le plus précis. */
const length = (season: Season) => ahead(rank(season.from), rank(season.to)) + 1;

/** Jours avant le début de la période (0 le premier jour). */
const until = (season: Season, date: Date) => ahead(rankOf(date), rank(season.from));

export interface GalleryGroup {
  family: LookFamily;
  /** Au moins un style de la famille est de saison : elle est alors la première. */
  current: boolean;
  presets: LookPreset[];
}

/**
 * Styles d'une famille pour une date. Ceux de saison d'abord, la fête avant la saison qui la
 * contient (« Soir de fête » avant « Première neige » en décembre) ; puis les autres dans l'ordre
 * du calendrier, le prochain en premier ; ceux sans période (« Anniversaire ») à la fin. Le tri est
 * stable : à égalité, l'ordre de `LOOK_PRESETS`, qui est aussi celui des familles sans saison.
 */
function ordered(presets: LookPreset[], date: Date): LookPreset[] {
  const key = (preset: LookPreset): [number, number] => {
    const season = preset.season;
    if (!season) return [2, 0];
    return inSeason(season, date) ? [0, length(season)] : [1, until(season, date)];
  };
  return presets
    .map((preset) => ({ preset, key: key(preset) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1])
    .map(({ preset }) => preset);
}

/**
 * Galerie rangée par famille pour une date. La famille « saisons et fêtes » ouvre la galerie tant
 * qu'un de ses styles est de saison ; sinon elle la ferme, après les clairs, les sombres et les
 * matières (`LOOK_FAMILIES`).
 */
export function galleryFor(
  date: Date,
  presets: readonly LookPreset[] = LOOK_PRESETS,
): GalleryGroup[] {
  const groups = LOOK_FAMILIES.map((family) => {
    const own = presets.filter((p) => p.family === family);
    return {
      family,
      current: own.some((p) => p.season && inSeason(p.season, date)),
      presets: ordered(own, date),
    };
  }).filter((group) => group.presets.length > 0);
  // Tri stable : seules les familles de saison remontent, les autres gardent leur ordre.
  return groups.sort((a, b) => Number(b.current) - Number(a.current));
}
