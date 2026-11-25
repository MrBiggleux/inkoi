import { describe, expect, it } from 'vitest';
import type { MessageKey } from '@/i18n';
import { cellDisplay, chartData, groupLabel, timelineItems } from './format';

// Traduction factice : la clé et ses valeurs, pour vérifier quel texte est choisi.
const t = (key: MessageKey, values?: Record<string, string | number>) =>
  values ? `${key}(${Object.values(values).join(',')})` : key;

const date = { id: 'd', name: 'Échéance', kind: 'date' };

describe('tableau de bord : mise en forme', () => {
  it('libellés des groupes selon le type et la période', () => {
    const g = (key: string, label = key) => ({ key, label, count: 1 });
    expect(groupLabel({ ...g(''), other: true }, date, 'month', t, 'fr-FR')).toBe(
      'dashboard.groups.other',
    );
    expect(groupLabel(g(''), date, 'month', t, 'fr-FR')).toBe('dashboard.groups.empty');
    expect(groupLabel(g('2026-11'), date, 'month', t, 'fr-FR')).toBe('nov. 2026');
    expect(groupLabel(g('2026'), date, 'year', t, 'fr-FR')).toBe('2026');
    expect(groupLabel(g('2026-11-02'), date, 'week', t, 'fr-FR')).toMatch(
      /^dashboard\.weekOf\(2 nov\. 2026\)$/,
    );
    const check = { id: 'c', name: 'Payé', kind: 'checkbox' };
    expect(groupLabel(g('true'), check, null, t, 'fr-FR')).toBe('dashboard.groups.yes');
    expect(groupLabel(g('false'), check, null, t, 'fr-FR')).toBe('dashboard.groups.no');
    const select = { id: 's', name: 'Statut', kind: 'select' };
    expect(groupLabel(g('o1', 'À faire'), select, null, t, 'fr-FR')).toBe('À faire');
  });

  it('données du graphique : une valeur par groupe, vide si rien à agréger', () => {
    const data = chartData(
      {
        id: 'w',
        grouped: { id: 's', name: 'Statut', kind: 'select' },
        groups: [
          { key: 'o1', label: 'À faire', count: 2, value: 17 },
          { key: 'o2', label: 'En cours', count: 1 },
        ],
      },
      'Montant',
      null,
      t,
      'fr-FR',
    );
    expect(data).toEqual({
      labels: ['À faire', 'En cours'],
      series: [{ name: 'Montant', values: [17, null] }],
    });
  });

  it('cellules d’une liste dans la langue de l’interface', () => {
    expect(cellDisplay({ id: 'n', name: 'Prix', kind: 'number' }, '1234.5', 'fr-FR')).toBe(
      '1\u202f234,5',
    );
    expect(cellDisplay({ id: 'n', name: 'Prix', kind: 'number' }, 'abc', 'fr-FR')).toBe('abc');
    expect(cellDisplay(date, '2026-11-02', 'fr-FR')).toBe('2 nov. 2026');
    expect(cellDisplay(date, '', 'fr-FR')).toBe('');
  });

  it('frise : lignes datées seulement, repère d’aujourd’hui avant le premier point à venir', () => {
    const row = (id: string, d: string) => ({ id, title: id, cells: { d } });
    const { items, todayAt } = timelineItems(
      [row('a', '2026-11-01'), row('b', ''), row('c', '2026-11-25T10:00'), row('d', '2027-01-03')],
      'd',
      '2026-11-25',
    );
    expect(items.map((i) => [i.row.id, i.day, i.past])).toEqual([
      ['a', '2026-11-01', true],
      ['c', '2026-11-25', false],
      ['d', '2027-01-03', false],
    ]);
    expect(todayAt).toBe(1);
    expect(timelineItems([row('a', '2020-01-01')], 'd', '2026-11-25').todayAt).toBe(1);
  });
});
