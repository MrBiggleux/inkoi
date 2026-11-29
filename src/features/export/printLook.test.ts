import { describe, expect, it } from 'vitest';
import {
  PAGE_BACKDROPS,
  PAGE_BACKGROUNDS,
  PAGE_TEXTS,
  PRINT,
} from '@/features/theme/contentColors';
import { docToHtml } from './html';
import { docToPdfDefinition } from './pdf';
import { lookCss, printLook, solidOf } from './printLook';

const doc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Avant' }] },
    { type: 'horizontalRule' },
    { type: 'paragraph', content: [{ type: 'text', text: 'Après' }] },
  ],
};

describe('apparence reprise dans les exports (#315)', () => {
  it('variantes claires ; rien à reprendre sans apparence', () => {
    expect(printLook(undefined)).toBeUndefined();
    expect(printLook({})).toBeUndefined();
    const look = printLook({ sheet: true, backdrop: 'lagoon', background: 'sky', text: 'ink' });
    expect(look).toEqual({
      sheet: { backdrop: PAGE_BACKDROPS.find((b) => b.id === 'lagoon')!.light },
      paper: PAGE_BACKGROUNDS.find((b) => b.id === 'sky')!.light,
      text: PAGE_TEXTS.find((c) => c.id === 'ink')!.light,
    });
    expect(printLook({ sheet: true })?.sheet?.backdrop).toBe(PRINT.backdrop);
    expect(solidOf('linear-gradient(160deg, #cfe9e4 0%, #cddff2 100%)')).toBe('#cfe9e4');
  });

  it('un style toujours sombre s’imprime dans sa variante claire (ADR 0019 §4)', () => {
    const midnight = { sheet: true, backdrop: 'midnight', background: 'periwinkle' } as const;
    // L'ambiance ne change rien à l'export : mêmes couleurs avec et sans elle.
    expect(printLook({ ...midnight, mood: 'dark' })).toEqual(printLook(midnight));
    const look = printLook({ ...midnight, mood: 'dark' })!;
    expect(look.paper).toBe(PAGE_BACKGROUNDS.find((b) => b.id === 'periwinkle')!.light);
    expect(look.sheet?.backdrop).toBe(PAGE_BACKDROPS.find((b) => b.id === 'midnight')!.light);
  });

  it('PDF : un arrière-plan à motif donne la couleur de son fond, pas celle d’un point', () => {
    const solid = (id: string) => solidOf(PAGE_BACKDROPS.find((b) => b.id === id)!.light);
    // Les points du motif sont en rgba() : le premier `#rrggbb` est celui du dernier calque.
    expect(solid('lights')).toBe('#dcecd8');
    expect(solid('snow')).toBe('#bcd0e6');
    expect(solid('confetti')).toBe('#fbe3ea');
    expect(solid('kraft')).toBe('#d3b58a');
    expect(solid('weave')).toBe('#e6dccb');
  });

  it('HTML : feuille sur son arrière-plan, texte et séparateur', () => {
    const html = docToHtml(
      'Note',
      doc,
      printLook({ sheet: true, backdrop: 'moss', text: 'forest', divider: 'hand', accent: 'sage' }),
    );
    expect(html).toContain(`background: ${PAGE_BACKDROPS.find((b) => b.id === 'moss')!.light}`);
    expect(html).toContain('box-shadow');
    expect(html).toContain('mask:');
    expect(html).toContain(PAGE_TEXTS.find((c) => c.id === 'forest')!.light);
    // Sans apparence, l'export est celui d'avant.
    expect(docToHtml('Note', doc)).not.toContain('box-shadow');
    expect(lookCss(undefined)).toBe('');
  });

  it('PDF : fond et feuille sous chaque page, séparateur à la main', () => {
    const plain = docToPdfDefinition('Note', doc);
    expect(plain.background).toBeUndefined();
    const def = docToPdfDefinition(
      'Note',
      doc,
      printLook({ sheet: true, backdrop: 'sunrise', divider: 'hand' }),
    );
    const background = (def.background as unknown as () => { canvas: { color: string }[] })();
    expect(background.canvas[0].color).toBe('#f7d9c4');
    expect(background.canvas[1].color).toBe(PRINT.paper);
    expect(JSON.stringify(def.content)).toContain('"polyline"');
  });
});

describe('séparateurs décoratifs et saut de page (#316)', () => {
  const styled = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Un' }] },
      { type: 'horizontalRule', attrs: { variant: 'dots' } },
      { type: 'pageBreak' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Deux' }] },
    ],
  };

  it('HTML : classe du séparateur et vrai saut à l’impression', () => {
    const html = docToHtml('Note', styled);
    expect(html).toContain('<hr class="divider-dots">');
    expect(html).toContain('<div class="page-break"></div>');
    expect(html).toMatch(/hr\.divider-dots \{[^}]*radial-gradient/);
    expect(html).toContain('break-after: page');
  });

  it('PDF : style du séparateur, puis saut de page', () => {
    const content = docToPdfDefinition('Note', styled).content as unknown as Record<
      string,
      unknown
    >[];
    const json = JSON.stringify(content);
    expect(json).toContain('"dash":{"length":0.01,"space":16}');
    expect(content.some((c) => c.pageBreak === 'after')).toBe(true);
  });

  it('le style du séparateur l’emporte sur celui de la page', () => {
    const def = docToPdfDefinition('Note', styled, printLook({ divider: 'hand' }));
    expect(JSON.stringify(def.content)).not.toContain('"polyline"');
  });
});
