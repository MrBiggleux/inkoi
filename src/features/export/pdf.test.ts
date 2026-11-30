import { describe, expect, it } from 'vitest';
import { exportPage, FORMAT_LABELS } from './index';
import { docToPdfDefinition, notebookToPdfDefinition, pdfText, tableToPdfDefinition } from './pdf';
import { databaseTable } from './table';
import { makePage, SAMPLE_DATABASE, SAMPLE_DOC, SAMPLE_NOTEBOOK } from './test-fixtures';

describe('définition pdfmake', () => {
  it('document : titre, filet et blocs', () => {
    const def = docToPdfDefinition('📝 Réunion', SAMPLE_DOC);
    const content = def.content as unknown[];
    expect(content[0]).toMatchObject({ text: 'Réunion', style: 'title' });
    expect(JSON.stringify(content)).toContain('"style":"h1"');
    expect(JSON.stringify(content)).toContain('"ol"');
    expect(JSON.stringify(content)).toContain('"start":3');
    expect(JSON.stringify(content)).toContain('2 + 3 * 4');
    expect(def.pageSize).toBe('A4');
  });

  it('exposant et indice : positions de pdfmake', () => {
    const json = JSON.stringify(docToPdfDefinition('Doc', SAMPLE_DOC).content);
    expect(json).toContain('{"text":"2","sup":true}');
    expect(json).toContain('{"text":"2","sub":true}');
  });

  it('retire les emoji absents de la police', () => {
    expect(pdfText('🚀 Fusée ✅ ok')).toBe(' Fusée  ok');
  });

  it("base de données : tableau avec ligne d'en-tête, paysage au-delà de 6 colonnes", () => {
    const def = tableToPdfDefinition('Base', databaseTable(SAMPLE_DATABASE));
    expect(def.pageOrientation).toBe('landscape');
    const table = (def.content as { table?: { headerRows: number; body: unknown[][] } }[]).find(
      (c) => c.table,
    )!;
    expect(table.table!.headerRows).toBe(1);
    expect(table.table!.body).toHaveLength(3);
  });

  it('carnet : SVG pleine page A4', () => {
    const def = notebookToPdfDefinition('Carnet', SAMPLE_NOTEBOOK);
    expect(def.pageMargins).toEqual([0, 0, 0, 0]);
    const [node] = def.content as { svg: string; width: number }[];
    expect(node.svg).toContain('viewBox="0 0 1000 1414"');
    expect(node.width).toBeCloseTo(595.28);
  });
});

describe('rendu PDF', () => {
  it('produit un PDF non vide', { timeout: 30_000 }, async () => {
    const result = await exportPage(makePage('document', SAMPLE_DOC), 'pdf');
    expect(result.mime).toBe(FORMAT_LABELS.pdf.mime);
    const bytes = new Uint8Array(await result.data.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
  });
});
