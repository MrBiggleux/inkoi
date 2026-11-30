import {
  BookOpenCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListTodo,
  PenLine,
  Telescope,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import { openLog, openTodayLog } from '@/store/bulletJournal';
import { openJournalDay } from '@/store/journal';
import { useLibrary } from '@/store/library';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { Select } from '@/bestiaire/Select';
import { SpaceDot } from '@/features/spaces/SpaceSwitcher';
import { journalSpace, spaceName, useHasSpaces, useSpaces } from '@/store/spaces';
import {
  addDays,
  dayDate,
  dayKey,
  journalEntries,
  monthGrid,
  onThisDay,
  readJournal,
  shiftMonth,
} from './model';
import { JournalLockBar } from './JournalLock';
import { INDEX_LOG } from './logs';
import './journal.css';
import { pageOpener } from '@/app/pageOpener';

/** Pas des touches du calendrier : flèches (un jour, une semaine), Page préc./suiv. (un mois). */
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * Panneau « Journal » (#110, maquette `a-light-journal`) : le mois en cours, un point sous chaque
 * jour écrit, et « ce jour-là » (les entrées des années passées au jour choisi). Un clic ou
 * Entrée ouvre l'entrée du jour, ou la crée. Navigation au clavier comme une grille de dates
 * (WAI-ARIA « Date Picker Dialog ») : un seul jour est dans l'ordre de tabulation.
 */
export function JournalPanel() {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const today = dayKey(new Date(now));
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const loaded = useLibrary((s) => s.loaded);
  // Entrée ouverte : seulement si une page est affichée (pas l'accueil ni la bibliothèque).
  const currentId = useWorkspace((s) => s.currentId);
  const pageShown = useUiStore((s) => s.view === 'page');
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);

  // Astuce React : `useMemo` évite de reparcourir toutes les pages à chaque rendu ; il ne
  // recalcule que si la liste des pages ou les métadonnées changent (comme un `computed`).
  const entries = useMemo(() => journalEntries(pages, metas), [pages, metas]);
  // Jour de l'entrée ouverte, sinon aujourd'hui : c'est lui que le calendrier montre.
  const openDate =
    pageShown && currentId ? readJournal(metas.get(currentId)?.appearance)?.date : undefined;
  const [focused, setFocused] = useState(openDate ?? today);
  const [shown, setShown] = useState(() => {
    const d = dayDate(openDate ?? today);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  // Une autre entrée ouverte (raccourci, accueil) : le calendrier la suit. Astuce React :
  // ajuster l'état pendant le rendu quand une prop change, plutôt qu'un `useEffect` qui
  // dessinerait d'abord l'ancien mois (https://react.dev/learn/you-might-not-need-an-effect).
  const [followed, setFollowed] = useState(openDate);
  if (openDate !== followed) {
    setFollowed(openDate);
    if (openDate) {
      const d = dayDate(openDate);
      setFocused(openDate);
      setShown({ year: d.getFullYear(), month: d.getMonth() });
    }
  }

  const weeks = useMemo(() => monthGrid(shown.year, shown.month), [shown]);
  const memories = useMemo(() => onThisDay(entries, focused), [entries, focused]);
  const monthLabel = new Date(shown.year, shown.month, 1, 12).toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
  });
  const weekdays = useMemo(
    // 5 janvier 2026 : un lundi.
    () =>
      Array.from({ length: 7 }, (_, i) =>
        new Date(2026, 0, 5 + i).toLocaleDateString(locale, { weekday: 'narrow' }),
      ),
    [locale],
  );
  const longDate = (key: string) =>
    dayDate(key).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const shortDate = (key: string) =>
    dayDate(key).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });

  const grid = useRef<HTMLDivElement>(null);
  // Après un déplacement au clavier, le focus suit le jour (même s'il change de mois). Astuce
  // React : une ref, pas un état, pour une intention qui ne change pas le rendu ; l'effet sans
  // dépendances la consomme après chaque rendu.
  const pendingFocus = useRef<string | null>(null);
  useEffect(() => {
    const key = pendingFocus.current;
    if (!key) return;
    pendingFocus.current = null;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)?.focus();
  });

  const goTo = (key: string) => {
    setFocused(key);
    const d = dayDate(key);
    if (d.getFullYear() !== shown.year || d.getMonth() !== shown.month)
      setShown({ year: d.getFullYear(), month: d.getMonth() });
    pendingFocus.current = key;
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    let next: string | null = null;
    if (e.key in STEPS) next = addDays(focused, STEPS[e.key]);
    else if (e.key === 'PageUp' || e.key === 'PageDown') {
      const d = dayDate(focused);
      const { year, month } = shiftMonth(
        d.getFullYear(),
        d.getMonth(),
        e.key === 'PageUp' ? -1 : 1,
      );
      const last = new Date(year, month + 1, 0).getDate();
      next = dayKey(new Date(year, month, Math.min(d.getDate(), last), 12));
    } else if (e.key === 'Home') next = addDays(focused, -((dayDate(focused).getDay() + 6) % 7));
    else if (e.key === 'End') next = addDays(focused, 6 - ((dayDate(focused).getDay() + 6) % 7));
    if (!next) return;
    e.preventDefault();
    goTo(next);
  };
  const month = (step: number) => setShown((s) => shiftMonth(s.year, s.month, step));

  return (
    <div className="side-panel journal-panel">
      {/* Verrou du journal (#111) : activer, ouvrir, refermer. */}
      <JournalLockBar />
      <header className="journal-month">
        <button
          type="button"
          className="icon-btn"
          aria-label={t('journal.previousMonth')}
          onClick={() => month(-1)}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <h2 aria-live="polite">{monthLabel}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('journal.nextMonth')}
          onClick={() => month(1)}
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </header>
      <div
        ref={grid}
        className="journal-calendar"
        role="grid"
        aria-label={t('journal.calendar')}
        onKeyDown={onKey}
      >
        <div role="row" className="journal-week">
          {weekdays.map((d, i) => (
            <span key={i} role="columnheader" className="journal-weekday">
              {d}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div role="row" className="journal-week" key={week[0].key}>
            {week.map(({ key, inMonth }) => {
              const written = entries.has(key);
              const classes = [
                'journal-day',
                inMonth ? '' : 'outside',
                written ? 'written' : '',
                key === today ? 'today' : '',
                key === openDate ? 'open' : '',
              ];
              return (
                <span role="gridcell" key={key}>
                  <button
                    type="button"
                    data-day={key}
                    className={classes.filter(Boolean).join(' ')}
                    tabIndex={key === focused ? 0 : -1}
                    aria-current={key === today ? 'date' : undefined}
                    aria-pressed={key === openDate}
                    aria-label={t(written ? 'journal.dayWritten' : 'journal.dayEmpty', {
                      date: longDate(key),
                    })}
                    onFocus={() => setFocused(key)}
                    onClick={() => {
                      setFocused(key);
                      void openJournalDay(key);
                    }}
                  >
                    {Number(key.slice(8))}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <JournalActions today={today} written={entries.has(today)} />
      <section className="journal-memories" aria-labelledby="journal-memories">
        <h3 id="journal-memories" className="panel-heading">
          {t('journal.onThisDay')}
        </h3>
        {memories.length === 0 ? (
          <p className="journal-empty">{t('journal.onThisDayEmpty')}</p>
        ) : (
          <ul>
            {memories.map(({ date, years, page }) => (
              <li key={date}>
                <button type="button" {...pageOpener(page.id)}>
                  <span className="journal-memory-date">{shortDate(date)}</span>
                  <span className="journal-memory-title">{page.title || t('common.untitled')}</span>
                  <span className="journal-memory-ago">
                    {t('journal.yearsAgo', { count: years })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <JournalSpace />
    </div>
  );
}

/**
 * « Ajouter au journal » : l'entrée du jour et les registres du bullet journal (#114), créés au
 * premier clic, puis l'index. Mêmes lignes que le panneau Insérer (`.panel-action`, shell.css) :
 * icône, titre, précision, sur toute la largeur du panneau.
 */
function JournalActions({ today, written }: { today: string; written: boolean }) {
  const t = useT();
  const locale = useLocale();
  // Astuce React : un tableau de descriptions rendu par `map` plutôt que cinq boutons recopiés ;
  // ajouter une action, c'est ajouter une ligne de données.
  const date = dayDate(today);
  const actions = [
    {
      key: 'entry',
      icon: <PenLine size={16} />,
      title: t('journal.add.entry'),
      hint: written
        ? t('journal.add.entryWritten')
        : date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
      run: () => void openJournalDay(today),
    },
    {
      key: 'daily',
      icon: <ListTodo size={16} />,
      title: t('journal.bujo.dailyToday'),
      hint: t('journal.add.dailyHint'),
      run: () => void openTodayLog('daily'),
    },
    {
      key: 'monthly',
      icon: <CalendarDays size={16} />,
      title: t('journal.bujo.monthlyNow'),
      hint: date.toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
      run: () => void openTodayLog('monthly'),
    },
    {
      key: 'future',
      icon: <Telescope size={16} />,
      title: t('journal.bujo.future'),
      hint: t('journal.add.futureHint'),
      run: () => void openTodayLog('future'),
    },
    {
      key: 'index',
      icon: <BookOpenCheck size={16} />,
      title: t('journal.bujo.index'),
      hint: t('journal.add.indexHint'),
      run: () => void openLog(INDEX_LOG),
    },
  ];
  return (
    <section className="journal-actions" aria-labelledby="journal-actions">
      <h3 id="journal-actions" className="panel-heading">
        {t('journal.add.title')}
      </h3>
      {actions.map((action) => (
        <button key={action.key} type="button" className="panel-action" onClick={action.run}>
          <span className="panel-action-icon" aria-hidden>
            {action.icon}
          </span>
          <span className="panel-action-text">
            <strong>{action.title}</strong>
            <span>{action.hint}</span>
          </span>
        </button>
      ))}
    </section>
  );
}

/** Espace où naît la page du jour (E1.4), seulement s'il y a plusieurs espaces. */
function JournalSpace() {
  const t = useT();
  const hasSpaces = useHasSpaces();
  const spaces = useSpaces((s) => s.spaces);
  // Relu à chaque rendu : le choix enregistré, ou l'espace par défaut s'il a disparu.
  useSpaces((s) => s.journalSpace);
  const value = journalSpace();
  if (!hasSpaces || !value) return null;
  return (
    <section className="journal-space">
      <span id="journal-space-label">{t('spaces.journal')}</span>
      <Select
        aria-label={t('spaces.journal')}
        title={t('spaces.journalHint')}
        value={value}
        options={spaces.map((space) => ({
          value: space.id,
          label: spaceName(space),
          icon: <SpaceDot color={space.color} />,
        }))}
        onChange={(id) => void useSpaces.getState().setJournalSpace(id)}
      />
    </section>
  );
}
