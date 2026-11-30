import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import type { JiraIssue } from '@/lib/jira';
import {
  assignedForHome,
  clampSize,
  missingByGroup,
  sizesOf,
  storedSize,
  sizeFromDrag,
  sizeFromKey,
  sizeOf,
  shownWidth,
  withSize,
  WIDGET_GROUPS,
  WIDGET_SIZES,
  WIDGET_TYPES,
  dailyPage,
  dayKey,
  dayOfYear,
  DEFAULT_HOME,
  greetingOf,
  journalDate,
  missingWidgets,
  moveWidget,
  quoteIndex,
  readHomeSettings,
  todayTasks,
  withJournalDate,
} from './model';

describe('réglages de l’accueil', () => {
  it('reprend le défaut et nettoie les widgets inconnus ou en double', () => {
    expect(readHomeSettings(null)).toEqual(DEFAULT_HOME);
    expect(
      readHomeSettings({ startup: false, widgets: ['tasks', 'météo', 'tasks', 'quote'] }),
    ).toEqual({
      startup: false,
      widgets: ['tasks', 'quote'],
      sizes: {},
    });
    expect(readHomeSettings({ widgets: [] }).widgets).toEqual([]);
  });

  it('propose les widgets absents et déplace d’une place', () => {
    expect(missingWidgets(['quote', 'today'])).toEqual([
      'tasks',
      'recents',
      'pinned',
      'jira',
      'onThisDay',
      'writing',
    ]);
    expect(moveWidget(['today', 'quote', 'tasks'], 'quote', -1)).toEqual([
      'quote',
      'today',
      'tasks',
    ]);
    expect(moveWidget(['today', 'quote'], 'quote', 1)).toEqual(['today', 'quote']);
    expect(moveWidget(['today'], 'tasks', 1)).toEqual(['today']);
  });
});

describe('jour et salutation', () => {
  it('salue selon l’heure', () => {
    expect([3, 9, 14, 20].map(greetingOf)).toEqual(['night', 'morning', 'afternoon', 'evening']);
  });

  it('date à l’heure locale, citation stable sur la journée', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(dayOfYear(new Date(2026, 0, 1, 0, 5))).toBe(1);
    expect(dayOfYear(new Date(2026, 11, 31, 23, 0))).toBe(365);
    const morning = quoteIndex(new Date(2026, 10, 17, 7), 9);
    expect(quoteIndex(new Date(2026, 10, 17, 22), 9)).toBe(morning);
    expect(quoteIndex(new Date(2026, 10, 18, 7), 9)).toBe((morning + 1) % 9);
  });
});

describe('page du jour', () => {
  const page = (id: string): PageSummary => ({
    id,
    parentId: null,
    title: id,
    icon: null,
    kind: 'document',
    position: 0,
    updatedAt: '2026-11-17',
    spaceId: 'personal',
  });
  const meta = (pageId: string, appearance: unknown): PageMeta => ({
    pageId,
    pinned: false,
    tags: [],
    appearance,
  });

  it('se retrouve par sa date de journal, sans toucher au reste de l’apparence', () => {
    const appearance = withJournalDate({ cover: { style: 'color' } }, '2026-11-17');
    expect(appearance).toEqual({ cover: { style: 'color' }, journal: { date: '2026-11-17' } });
    expect(journalDate(appearance)).toBe('2026-11-17');
    expect(journalDate({ journal: { date: 'hier' } })).toBeNull();
    const metas = new Map([
      ['hier', meta('hier', withJournalDate(null, '2026-11-16'))],
      ['jour', meta('jour', appearance)],
      ['supprimée', meta('supprimée', withJournalDate(null, '2026-11-18'))],
    ]);
    const pages = [page('hier'), page('jour')];
    expect(dailyPage(pages, metas, '2026-11-17')?.id).toBe('jour');
    expect(dailyPage(pages, metas, '2026-11-18')).toBeNull();
  });
});

describe('tâches du jour', () => {
  const item = (rowId: string, date: string, done = false) => ({
    pageId: 'p',
    rowId,
    propertyId: 'due',
    title: rowId,
    date,
    reminder: 'none' as const,
    done,
  });

  it('en retard, puis du jour, puis cochées du jour ; rien des autres jours', () => {
    const now = new Date(2026, 10, 17, 10);
    const items = [
      item('demain', '2026-11-18'),
      item('cochée', '2026-11-17', true),
      item('midi', '2026-11-17T12:00'),
      item('hier', '2026-11-16'),
      item('ancienne cochée', '2026-11-10', true),
      item('matin', '2026-11-17T08:00'),
    ];
    expect(todayTasks(items, now).map((i) => i.rowId)).toEqual(['hier', 'matin', 'midi', 'cochée']);
  });
});

describe('tickets Jira assignés', () => {
  const issue = (key: string, dueDate: string | null) => ({ key, dueDate }) as JiraIssue;
  it('met les échéances en tête, la plus proche d’abord, puis garde l’ordre reçu', () => {
    const sorted = assignedForHome([
      issue('A-1', null),
      issue('A-2', '2026-11-30'),
      issue('A-3', null),
      issue('A-4', '2026-11-02T00:00:00Z'),
    ]);
    expect(sorted.map((i) => i.key)).toEqual(['A-4', 'A-2', 'A-1', 'A-3']);
  });
});

describe('taille des widgets', () => {
  // Grille de l'accueil à 1 280 px, panneaux ouverts : deux colonnes de 307 px.
  const grid = { column: 307, columns: 2, row: 130, columnGap: 20, rowGap: 20 };

  it('un réglage d’avant le redimensionnement garde l’allure d’alors', () => {
    const old = readHomeSettings({ startup: true, widgets: ['today', 'quote', 'tasks'] });
    expect(old.sizes).toEqual({});
    // Page du jour haute (deux rangées de 280 px d'avant : quatre de 130), les autres d'une.
    expect(sizeOf(old.sizes, 'today')).toEqual({ w: 1, h: 4 });
    expect(sizeOf(old.sizes, 'quote')).toEqual({ w: 1, h: 2 });
    for (const type of WIDGET_TYPES) {
      const { initial, min } = WIDGET_SIZES[type];
      expect(initial.w).toBeGreaterThanOrEqual(min.w);
      expect(initial.h).toBeGreaterThanOrEqual(min.h);
    }
  });

  it('lit les tailles telles quelles, seulement celles des widgets affichés', () => {
    const read = readHomeSettings({
      widgets: ['tasks', 'pinned', 'quote', 'recents', 'today'],
      sizes: {
        tasks: { w: 2, h: 3 },
        pinned: { w: 1, h: 0.4 },
        quote: { w: 6, h: 8 },
        météo: { w: 2, h: 2 },
        recents: { w: '2', h: 2 },
        today: { w: 1, h: 4 },
        // Widget retiré : sa taille ne revient pas avec lui.
        jira: { w: 3, h: 3 },
      },
    });
    // Rien n'est borné à la lecture (une version plus récente peut aller plus loin) ; la taille
    // par défaut et l'illisible ne sont pas gardés.
    expect(read.sizes).toEqual({
      tasks: { w: 2, h: 3 },
      pinned: { w: 1, h: 0.4 },
      quote: { w: 6, h: 8 },
    });
    expect(readHomeSettings({ sizes: [1, 2] }).sizes).toEqual({});
  });

  it('borne à l’affichage, pas dans ce qui est enregistré', () => {
    const sizes = { quote: { w: 6, h: 8 }, pinned: { w: 1, h: 0.4 } };
    expect(sizeOf(sizes, 'quote')).toEqual({ w: 4, h: 6 });
    expect(sizeOf(sizes, 'pinned')).toEqual({ w: 1, h: 1 });
    expect(storedSize(sizes, 'quote')).toEqual({ w: 6, h: 8 });
    // Changer une autre taille laisse celle-ci telle quelle.
    expect(withSize(sizes, 'tasks', { w: 2, h: 2 })).toEqual({ ...sizes, tasks: { w: 2, h: 2 } });
    // Changer sa hauteur garde la largeur venue d'ailleurs.
    expect(sizeFromKey('quote', sizes.quote, 'ArrowUp', 4)).toEqual({ w: 6, h: 5 });
    expect(sizeFromKey('quote', sizes.quote, 'ArrowLeft', 4)).toEqual({ w: 3, h: 8 });
    expect(clampSize('pinned', { w: -3, h: 0.4 })).toEqual({ w: 1, h: 1 });
  });

  it('ne garde que les écarts au défaut, et rend le même objet sans changement', () => {
    const sizes = withSize({}, 'tasks', { w: 2, h: 3 });
    expect(sizes).toEqual({ tasks: { w: 2, h: 3 } });
    expect(withSize(sizes, 'tasks', { w: 2, h: 3 })).toBe(sizes);
    expect(withSize(sizes, 'tasks', { w: 1, h: 2 })).toEqual({});
    expect(withSize({}, 'today', { w: 1, h: 4 })).toEqual({});
  });

  it('un widget retiré perd sa taille', () => {
    expect(sizesOf({ tasks: { w: 2, h: 3 }, quote: { w: 2, h: 2 } }, ['quote'])).toEqual({
      quote: { w: 2, h: 2 },
    });
  });

  it('geste : la case la plus proche, bornée par les colonnes à l’écran', () => {
    const start = { width: 307, height: 280 };
    const from = { w: 1, h: 2 };
    expect(sizeFromDrag('tasks', from, start, { x: 0, y: 0 }, grid)).toEqual(from);
    // Un peu plus d'une demi-colonne : la colonne suivante.
    expect(sizeFromDrag('tasks', from, start, { x: 170, y: 0 }, grid)).toEqual({ w: 2, h: 2 });
    expect(sizeFromDrag('tasks', from, start, { x: 150, y: 0 }, grid)).toEqual(from);
    // Au-delà de la grille : deux colonnes ; trop petit : la minimale.
    expect(sizeFromDrag('tasks', from, start, { x: 2000, y: 300 }, grid)).toEqual({ w: 2, h: 4 });
    expect(sizeFromDrag('tasks', from, start, { x: -900, y: -900 }, grid)).toEqual(from);
    expect(sizeFromDrag('pinned', from, start, { x: 0, y: -90 }, grid)).toEqual({ w: 1, h: 1 });
  });

  it('une grille plus étroite ne fait pas perdre la largeur choisie', () => {
    const wide = { w: 4, h: 2 };
    expect(shownWidth(wide, 2)).toBe(2);
    // Agrandir en hauteur sur deux colonnes : la largeur de quatre reste enregistrée.
    expect(
      sizeFromDrag('recents', wide, { width: 634, height: 280 }, { x: 0, y: 160 }, grid),
    ).toEqual({ w: 4, h: 3 });
    expect(sizeFromKey('recents', wide, 'ArrowDown', 2)).toEqual({ w: 4, h: 3 });
    expect(sizeFromKey('recents', wide, 'ArrowRight', 2)).toEqual({ w: 4, h: 2 });
    // Réduire la largeur part de ce qui est affiché.
    expect(sizeFromKey('recents', wide, 'ArrowLeft', 2)).toEqual({ w: 1, h: 2 });
  });

  it('clavier : un pas par flèche, borné', () => {
    expect(sizeFromKey('quote', { w: 1, h: 2 }, 'ArrowRight', 4)).toEqual({ w: 2, h: 2 });
    expect(sizeFromKey('quote', { w: 1, h: 2 }, 'ArrowUp', 4)).toEqual({ w: 1, h: 2 });
    expect(sizeFromKey('quote', { w: 4, h: 6 }, 'ArrowDown', 4)).toEqual({ w: 4, h: 6 });
    expect(sizeFromKey('quote', { w: 1, h: 2 }, 'Enter', 4)).toBeNull();
  });

  it('sélecteur : chaque widget dans un seul groupe, groupes vides retirés', () => {
    const grouped = Object.values(WIDGET_GROUPS).flat();
    expect([...grouped].sort()).toEqual([...WIDGET_TYPES].sort());
    expect(missingByGroup(['tasks', 'jira', 'today'])).toEqual([
      ['journal', ['onThisDay', 'writing', 'quote']],
      ['pages', ['recents', 'pinned']],
    ]);
  });
});
