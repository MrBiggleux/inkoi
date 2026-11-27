import { describe, expect, it } from 'vitest';
import { tablePageToHtml } from './html';
import { tablePageToMarkdown } from './markdown';
import { tableToCsv } from './csv';
import { firstTable, spreadsheetTables } from './table';

describe('export d’un classeur', () => {
  const content = {
    name: 'Synthèse',
    cells: { A1: { v: 'Total' }, A2: { v: '=Ventes!B2*2' } },
    sheets: [{ name: 'Ventes', cells: { A1: { v: 'Mois' }, B1: { v: 'CA' }, B2: { v: '21' } } }],
  };

  it('donne un tableau par feuille, formules entre feuilles calculées', () => {
    const tables = spreadsheetTables(content);
    expect(tables.map((s) => s.name)).toEqual(['Synthèse', 'Ventes']);
    expect(tables[0].table.rows).toEqual([['42']]);
    expect(tables[1].table.headers).toEqual(['Mois', 'CA']);
  });

  it('met un titre par feuille en Markdown et en HTML', () => {
    const tables = spreadsheetTables(content);
    const md = tablePageToMarkdown('Budget', tables);
    expect(md).toContain('## Synthèse');
    expect(md).toContain('## Ventes');
    const html = tablePageToHtml('Budget', tables);
    expect(html).toContain('<h2>Ventes</h2>');
    expect(tableToCsv(firstTable(tables))).toContain('Total');
  });

  it('une seule feuille : un tableau sans titre, comme avant', () => {
    const tables = spreadsheetTables({ cells: { A1: { v: 'x' } } });
    expect(tables).toHaveLength(1);
    expect(tables[0].name).toBe('');
    expect(tablePageToMarkdown('P', tables)).not.toContain('##');
  });
});

describe('couleurs des cellules à l’export (#20)', () => {
  const content = {
    cells: {
      A1: { v: 'Poste' },
      B1: { v: 'Montant' },
      A2: { v: 'Loyer', fill: '#d3e4f5' },
      B2: { v: '950' },
      A3: { v: 'Sorties' },
      B3: { v: '40' },
    },
    rows: 10,
    cols: 5,
    charts: [],
    rules: [
      { id: 'r', range: 'B2:B3', kind: 'greater', value: '100', fill: '#f6d3cf', color: '#8f2a20' },
    ],
  };

  it('reprend le fond choisi, la règle conditionnelle et une encre lisible', () => {
    const [{ table }] = spreadsheetTables(content);
    expect(table.fill?.[0]).toEqual(['#d3e4f5', '#f6d3cf']);
    expect(table.ink?.[0]).toEqual(['#2b2620', '#8f2a20']);
    expect(table.fill?.[1]).toEqual([undefined, undefined]);
    const html = tablePageToHtml('Budget', spreadsheetTables(content));
    expect(html).toContain('background:#f6d3cf;color:#8f2a20');
  });

  it('pas de couleurs : pas de tableaux de couleurs', () => {
    const [{ table }] = spreadsheetTables({ cells: { A1: { v: 'x' }, A2: { v: 'y' } } });
    expect(table.fill).toBeUndefined();
  });
});
