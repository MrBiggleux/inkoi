import { describe, expect, it } from 'vitest';
import type { DatabaseContent } from '@/features/database/model';
import { readDatabase, visibleRows } from '@/features/database/ops';
import { cellValue } from '@/features/database/values';
import { TEMPLATES } from '@/features/templates/catalog';
import { chipLabel, readRowLayout, recipeChips, recipePrintContent } from './model';

const book = () =>
  TEMPLATES.find((t) => t.id === 'recettes')!.build().content as DatabaseContent & {
    rows: { cover?: string; content?: unknown }[];
  };

describe('livre de recettes (D7.4)', () => {
  it('fiche mise en page : pastilles valides, dans l’ordre', () => {
    const db = book();
    const layout = readRowLayout(db)!;
    expect(layout.type).toBe('recipe');
    expect(layout.chips).toHaveLength(4);
    const chips = recipeChips(db, db.rows[0]);
    expect(chips.map((c) => c.text)).toEqual(['6', '55', 'Moyen', 'Végétarien']);
    expect(chipLabel(chips[0])).toBe('Personnes : 6');
    // Une pastille inconnue (propriété supprimée) est écartée.
    expect(
      readRowLayout({ ...db, rowLayout: { type: 'recipe', chips: ['x', layout.chips[0]] } })!.chips,
    ).toEqual([layout.chips[0]]);
    expect(readRowLayout({ ...db, rowLayout: undefined })).toBeNull();
  });

  it('galerie avec photo, recettes rapides filtrées, classement par catégorie', () => {
    const db = book();
    expect(db.views.map((v) => v.type)).toEqual(['gallery', 'gallery', 'board']);
    expect(db.rows.every((r) => r.cover?.startsWith('data:image/png;base64,'))).toBe(true);
    const total = db.properties.find((p) => p.type === 'formula')!;
    expect(db.rows.map((r) => cellValue(db, r as never, total))).toEqual([55, 40, 20]);
    const quick = visibleRows(db, db.views[1]);
    expect(quick).toHaveLength(1);
    expect(JSON.stringify(db.rows[0].content)).toContain('"type":"columns"');
  });

  it('document imprimé : photo, pastilles, puis la recette', () => {
    const db = book();
    const printed = recipePrintContent(
      recipeChips(db, db.rows[2]),
      db.rows[2].content,
      'data:image/png;base64,AAAA',
      'Mousse',
    ) as { content: { type: string }[] };
    expect(printed.content.map((n) => n.type).slice(0, 3)).toEqual([
      'image',
      'paragraph',
      'columns',
    ]);
    expect(recipePrintContent([], null, null, 'x')).toEqual({ type: 'doc', content: [] });
  });
  it('la mise en page survit à la lecture de la base', () => {
    const db = TEMPLATES.find((t) => t.id === 'recettes')!.build().content as DatabaseContent;
    expect(readRowLayout(readDatabase(db))?.chips).toHaveLength(4);
  });
});
