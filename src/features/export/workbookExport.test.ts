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
