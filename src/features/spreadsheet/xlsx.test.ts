import { readFileSync } from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync, zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readWorkbook, workbookValues } from './workbook';
import type { WorkbookContent } from './model';
import { readXlsx, workbookToXlsx, XlsxError } from './xlsx';

const name = (n: number) => `Feuille${n}`;

const content: WorkbookContent = {
  name: 'Budget',
  cells: {
    A1: { v: 'Poste', bold: true },
    B1: { v: 'Montant', bold: true, align: 'right' },
    A2: { v: 'Loyer', fill: '#d3e4f5' },
    B2: { v: '950', format: 'currency' },
    A3: { v: 'Sorties', italic: true, color: '#8f2a20' },
    B3: { v: '40,5', format: 'currency' },
    A4: { v: 'Total' },
    B4: { v: '=SOMME(B2:B3)', format: 'currency' },
    C2: { v: '27/11/2026' },
    C3: { v: '0,25', format: 'percent' },
    D2: { v: "'007" },
    D3: { v: 'VRAI' },
    E2: { v: '=Notes!A1&" !"' },
  },
  rows: 20,
  cols: 8,
  colWidths: { 0: 140 },
  charts: [],
  rules: [
    { id: 'a', range: 'B2:B3', kind: 'greater', value: '100', fill: '#f6d3cf', color: '#8f2a20' },
    { id: 'b', range: 'B2:B3', kind: 'between', value: '0', value2: '=$B$4', bold: true },
    { id: 'c', range: 'A:A', kind: 'contains', value: 'oy', fill: '#fbf0c4' },
    { id: 'd', range: 'C2:C9', kind: 'formula', value: '=C2>C3', fill: '#d6ecd9' },
    { id: 'e', range: 'B2:B3', kind: 'scale', low: '#ffffff', high: '#8fb6e3' },
    { id: 'f', range: 'B2:B3', kind: 'bars', bar: '#7fa7d9' },
    { id: 'g', range: 'D2:D9', kind: 'empty', fill: '#e6e3df' },
  ],
  sheets: [{ name: 'Notes', cells: { A1: { v: 'Bonjour' } }, rows: 10, cols: 5, charts: [] }],
};

describe('export XLSX', () => {
  const bytes = workbookToXlsx(readWorkbook(content, name));
  const files = unzipSync(bytes);
  const sheet1 = strFromU8(files['xl/worksheets/sheet1.xml']);

  it('produit un paquet Office Open XML complet', () => {
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    expect(strFromU8(files['xl/workbook.xml'])).toContain('<sheet name="Notes" sheetId="2"');
  });

  it('écrit les formules pour Excel, avec leur valeur calculée', () => {
    expect(sheet1).toContain('<c r="B4" s="');
    expect(sheet1).toContain('<f>SUM(B2:B3)</f><v>990.5</v>');
    expect(sheet1).toContain('<f>Notes!A1&amp;&quot; !&quot;</f><v>Bonjour !</v>');
  });

  it('écrit les dates en numéros de série et garde le texte forcé', () => {
    expect(sheet1).toMatch(/<c r="C2" s="\d+"><v>46353<\/v><\/c>/);
    expect(sheet1).toContain('<t xml:space="preserve">007</t>');
    expect(sheet1).toMatch(/<c r="D3" t="b"><v>1<\/v><\/c>/);
  });

  it('écrit la mise en forme conditionnelle', () => {
    expect(sheet1).toContain('operator="greaterThan"><formula>100</formula>');
    expect(sheet1).toContain('<formula>0</formula><formula>$B$4</formula>');
    expect(sheet1).toContain('type="colorScale"');
    expect(sheet1).toContain('<formula>C2&gt;C3</formula>');
  });
});

describe('aller-retour XLSX', () => {
  const back = readXlsx(workbookToXlsx(readWorkbook(content, name)));
  const book = readWorkbook(back.content, name);
  const [first, notes] = book.sheets;

  it('retrouve les feuilles, valeurs, formules et calculs', () => {
    expect(book.sheets.map((s) => s.name)).toEqual(['Budget', 'Notes']);
    expect(first.cells.B4.v).toBe('=SOMME(B2:B3)');
    expect(first.cells.D2.v).toBe("'007");
    expect(first.cells.D3.v).toBe('VRAI');
    expect(first.cells.C2).toEqual({ v: '46353', format: 'date' });
    expect(notes.cells.A1.v).toBe('Bonjour');
    const values = workbookValues(book);
    expect(values[0].B4).toBe(990.5);
    expect(values[0].E2).toBe('Bonjour !');
  });

  it('retrouve la mise en forme', () => {
    expect(first.cells.A1.bold).toBe(true);
    expect(first.cells.B1.align).toBe('right');
    expect(first.cells.A2.fill).toBe('#d3e4f5');
    expect(first.cells.A3).toMatchObject({ italic: true, color: '#8f2a20' });
    expect(first.cells.B2.format).toBe('currency');
    expect(first.cells.C3.format).toBe('percent');
    expect(first.colWidths?.[0]).toBe(140);
  });

  it('retrouve les règles dans le même ordre', () => {
    expect(first.rules?.map((r) => [r.kind, r.range, r.value ?? r.low ?? r.bar])).toEqual([
      ['greater', 'B2:B3', '100'],
      ['between', 'B2:B3', '0'],
      ['contains', 'A:A', 'oy'],
      ['formula', 'C2:C9', '=C2>C3'],
      ['scale', 'B2:B3', '#ffffff'],
      ['bars', 'B2:B3', '#7fa7d9'],
      ['empty', 'D2:D9', undefined],
    ]);
    expect(first.rules?.[0]).toMatchObject({ fill: '#f6d3cf', color: '#8f2a20' });
    expect(first.rules?.[1]).toMatchObject({ value2: '=$B$4', bold: true });
  });

  it('écrit les formules en anglais si l’interface l’est', () => {
    const english = readXlsx(workbookToXlsx(readWorkbook(content, name)), true);
    expect(english.content.cells.B4.v).toBe('=SUM(B2:B3)');
  });
});

describe('lecture d’un fichier venu d’ailleurs', () => {
  /** Classeur minimal écrit à la main : chaînes partagées et formule partagée. */
  const handmade = () => {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const files = {
      'xl/workbook.xml': strToU8(
        `<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="/xl/worksheets/data.xml"/></Relationships>',
      ),
      'xl/sharedStrings.xml': strToU8(
        `<sst ${ns}><si><t>Prix</t></si><si><r><t>Total </t></r><r><t>HT</t></r></si></sst>`,
      ),
      'xl/worksheets/data.xml': strToU8(
        `<worksheet ${ns}><sheetData>` +
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
          '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" ref="B2:B4" si="0">A2*2</f><v>4</v></c></row>' +
          '<row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/><v>6</v></c></row>' +
          '<row r="4"><c r="A4"><v>4</v></c><c r="B4"><f t="shared" si="0"/><v>8</v></c></row>' +
          '</sheetData></worksheet>',
      ),
    };
    return zipSync(files);
  };

  it('lit les chaînes partagées, les runs et les formules partagées', () => {
    const { content: read } = readXlsx(handmade());
    expect(read.name).toBe('Data');
    expect(read.cells.A1.v).toBe('Prix');
    expect(read.cells.B1.v).toBe('Total HT');
    expect(read.cells.B3.v).toBe('=A3*2');
    expect(read.cells.B4.v).toBe('=A4*2');
  });

  it('refuse ce qui n’est pas un classeur', () => {
    expect(() => readXlsx(strToU8('bonjour'))).toThrow(XlsxError);
    expect(() => readXlsx(zipSync({ 'a.txt': strToU8('x') }))).toThrow(XlsxError);
  });
});

describe('fichier réenregistré par LibreOffice Calc', () => {
  // Exemple fictif : le classeur ci-dessus exporté par Inkoi, ouvert puis enregistré en .xlsx
  // par LibreOffice (chaînes partagées, styles et règles à sa manière).
  const bytes = new Uint8Array(readFileSync(path.join(__dirname, 'fixtures/libreoffice.xlsx')));
  const book = readWorkbook(readXlsx(bytes).content, name);
  const [first] = book.sheets;

  it('lit valeurs, formules, formats et couleurs', () => {
    expect(book.sheets.map((s) => s.name)).toEqual(['Budget', 'Notes']);
    expect(first.cells.A1).toMatchObject({ v: 'Poste', bold: true });
    expect(first.cells.A2.fill).toBe('#d3e4f5');
    expect(first.cells.B2).toMatchObject({ v: '950', format: 'currency' });
    expect(first.cells.C2.format).toBe('date');
    expect(first.cells.C3.format).toBe('percent');
    expect(first.cells.D2.v).toBe("'007");
    expect(first.cells.B4.v).toBe('=SOMME(B2:B3)');
    const values = workbookValues(book);
    expect(values[0].B4).toBe(990.5);
    expect(values[0].E2).toBe('Bonjour !');
  });

  it('lit la mise en forme conditionnelle qu’il a gardée', () => {
    const kinds = first.rules?.map((r) => r.kind) ?? [];
    expect(kinds).toEqual(
      expect.arrayContaining(['greater', 'between', 'scale', 'bars', 'formula']),
    );
    expect(first.rules?.find((r) => r.kind === 'greater')).toMatchObject({
      range: 'B2:B3',
      value: '100',
      fill: '#f6d3cf',
    });
  });
});
