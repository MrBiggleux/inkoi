/*
 * Jours de la semaine dans une langue, dans l'ordre de sa semaine : lundi d'abord en français, en
 * anglais britannique et en serbe, dimanche d'abord en anglais des États-Unis. Sert au contenu
 * écrit dans la langue de l'interface (modèle « Semaine au tableau », ADR 0023, lot W1.8).
 */

/** Ce que les moteurs savent dire de la semaine d'une langue : deux écritures selon leur âge. */
type WeekAware = Intl.Locale & {
  getWeekInfo?: () => { firstDay?: number };
  weekInfo?: { firstDay?: number };
};

/**
 * Premier jour de la semaine d'une langue, de 1 (lundi) à 7 (dimanche), d'après les données du
 * moteur. Lundi (ISO 8601) quand il ne sait pas le dire : un vieux moteur, une langue inconnue.
 */
export function firstWeekday(locale: string): number {
  try {
    const aware = new Intl.Locale(locale) as WeekAware;
    const day = (aware.getWeekInfo?.() ?? aware.weekInfo)?.firstDay;
    return typeof day === 'number' && day >= 1 && day <= 7 ? day : 1;
  } catch {
    return 1;
  }
}

/** Nom d'un jour, de 1 (lundi) à 7 (dimanche) ; au-delà, la semaine suivante. Avec majuscule. */
function dayName(locale: string, width: 'long' | 'short', day: number): string {
  // Le 1er janvier 2024 est un lundi.
  const date = new Date(2024, 0, day);
  const name = new Intl.DateTimeFormat(locale, { weekday: width }).format(date).replace(/\.$/, '');
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

/**
 * Noms des sept jours, du premier jour de la semaine de la langue au dernier, avec une
 * majuscule : « Lundi » … « Dimanche », « Ponedeljak » … « Nedelja ».
 */
export function weekdayNames(locale: string, width: 'long' | 'short' = 'long'): string[] {
  const first = firstWeekday(locale);
  return Array.from({ length: 7 }, (_, n) => dayName(locale, width, first + n));
}

/** Du lundi au vendredi, par leur numéro : quel que soit le premier jour de la semaine. */
export const workdayNames = (locale: string): string[] =>
  [1, 2, 3, 4, 5].map((day) => dayName(locale, 'long', day));
