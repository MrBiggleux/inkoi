import { describe, expect, it } from 'vitest';
import { embeddedChart, sheetCharts } from './embed';

const name = (n: number) => `Feuille${n}`;
const content = {
  name: 'Synthèse',
  cells: {},
  rows: 10,
  cols: 5,
  charts: [{ id: 'c1', type: 'pie', title: 'Parts', range: 'A1:B3' }],
  sheets: [
    {
      name: 'Ventes',
      cells: {
        A1: { v: 'Mois' },
        B1: { v: 'CA' },
        A2: { v: 'Janvier' },
        B2: { v: '10' },
        A3: { v: 'Février' },
        B3: { v: '=B2*2' },
      },
      rows: 10,
      cols: 5,
      charts: [{ id: 'c2', type: 'bar', title: 'CA mensuel', range: 'A1:B3' }],
    },
  ],
};

describe('graphiques d’un tableur dans un document', () => {
  it('liste les graphiques de toutes les feuilles', () => {
    expect(sheetCharts(content, name).map((c) => [c.id, c.sheet, c.title])).toEqual([
      ['c1', 'Synthèse', 'Parts'],
      ['c2', 'Ventes', 'CA mensuel'],
    ]);
  });

  it('calcule les données sur la bonne feuille, formules comprises', () => {
    const found = embeddedChart(content, 'c2', name);
    expect(found?.chart.sheet).toBe('Ventes');
    expect(found?.data).toEqual({
      labels: ['Janvier', 'Février'],
      series: [{ name: 'CA', values: [10, 20] }],
    });
  });

  it('un graphique supprimé ne se retrouve pas', () => {
    expect(embeddedChart(content, 'disparu', name)).toBeNull();
    expect(embeddedChart(null, 'c1', name)).toBeNull();
  });
});
