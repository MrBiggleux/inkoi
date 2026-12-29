import { currentLocale, languageInfo, LANGUAGES, translate, type MessageKey } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import type { BookTexts } from '@/lib/backend';

/*
 * Mots et formats qu'un livre écrit lui-même (#718) : le cœur lit les dates, les recettes, les
 * fichiers et les cartes dans le document, l'interface lui donne ces textes (`Texts`,
 * `crates/inkoi-book/src/cards.rs`) dans la langue du **livre**, pas dans celle de l'application.
 * Un livre dans une langue qu'Inkoi ne parle pas a ses dates dans sa langue (`Intl` la connaît) et
 * les autres mots dans celle de l'application.
 */

/** Langue des textes et locale des dates d'un livre qui déclare `tag` (« fr », « en-US »…). */
function bookLanguage(tag: string | undefined): { language: string; locale: string } {
  const own = useLanguageStore.getState().language;
  const declared = (tag ?? '').trim().replace(/_/g, '-');
  let known: Intl.Locale;
  try {
    known = new Intl.Locale(declared);
  } catch {
    // Rien de déclaré, ou une langue écrite en toutes lettres : celle de l'application.
    return { language: own, locale: currentLocale() };
  }
  const info = LANGUAGES.find((l) => l.code === known.language);
  if (!info) return { language: own, locale: known.toString() };
  // Le serbe seul est cyrillique pour `Intl` ; Inkoi l'écrit en latin, sauf demande expresse.
  const plain = known.language === 'sr' ? !known.script : !known.region;
  return { language: info.code, locale: plain ? info.locale : known.toString() };
}

const pattern = (locale: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, calendar: 'gregory', numberingSystem: 'latn' });

/** Forme d'une date dans `locale`, avec un repère à la place de chaque valeur : « {day} {month} ». */
const shape = (locale: string, options: Intl.DateTimeFormatOptions) =>
  pattern(locale, options)
    .formatToParts(new Date(2026, 2, 12, 12))
    .map(({ type, value }) => (type in options ? `{${type}}` : value))
    .join('');

const DAY = { day: 'numeric', month: 'long', year: 'numeric' } as const;

export function bookTexts(tag?: string): BookTexts {
  const { language, locale } = bookLanguage(tag);
  const t = (key: MessageKey) => translate(language, key);
  // Les noms tels qu'ils s'écrivent dans une date (au génitif dans certaines langues).
  const full = pattern(locale, { weekday: 'long', ...DAY });
  const named = (type: 'month' | 'weekday', date: Date) =>
    full.formatToParts(date).find((p) => p.type === type)?.value ?? '';
  const digits = new Intl.NumberFormat(locale, { numberingSystem: 'latn' }).formatToParts(12345.6);
  // L'espace fine insécable des milliers manque aux polices du livre : une insécable ordinaire.
  const sign = (type: 'decimal' | 'group') =>
    (digits.find((p) => p.type === type)?.value ?? '').replace('\u202f', '\u00a0');
  const { locale: spoken } = languageInfo(language);
  return {
    fullDate: shape(locale, { weekday: 'long', ...DAY }),
    shortDate: shape(locale, DAY),
    monthYear: shape(locale, { month: 'long', year: 'numeric' }),
    // « à », « at », « u » : un mot d'Inkoi. Dans une langue qu'il ne parle pas, une virgule.
    dateTime:
      new Intl.Locale(locale).language === new Intl.Locale(spoken).language
        ? t('common.days.at')
        : '{day}, {time}',
    months: Array.from({ length: 12 }, (_, m) => named('month', new Date(2026, m, 12, 12))),
    // Le 5 janvier 2026 est un lundi.
    weekdays: Array.from({ length: 7 }, (_, d) => named('weekday', new Date(2026, 0, 5 + d, 12))),
    decimal: sign('decimal'),
    group: sign('group'),
    sizes: [t('common.units.b'), t('common.units.kb'), t('common.units.mb'), t('common.units.gb')],
    servings: t('pages.book.texts.servings'),
    file: t('exporting.file'),
    page: t('exporting.page'),
    tracker: {
      habit: t('editor.tracker.titlePlaceholder.habit'),
      mood: t('editor.tracker.titlePlaceholder.mood'),
      reading: t('editor.tracker.titlePlaceholder.reading'),
      days: t('pages.book.texts.days'),
      total: t('editor.tracker.total'),
      average: t('editor.tracker.average'),
    },
    jira: {
      board: t('exporting.jira.board'),
      mine: t('exporting.jira.mine'),
      filter: t('exporting.jira.filter'),
      query: t('exporting.jira.query'),
    },
    github: {
      open: t('github.issues.state.open'),
      closed: t('github.issues.state.closed'),
      notPlanned: t('github.issues.state.notPlanned'),
      review: t('github.pulls.lists.review'),
      authored: t('github.pulls.lists.authored'),
      assigned: t('github.pulls.lists.assigned'),
      watched: t('github.pulls.lists.watched'),
    },
    confluence: {
      favorites: t('exporting.confluence.favorites'),
      watched: t('exporting.confluence.watched'),
    },
  };
}
