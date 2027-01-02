import { describe, expect, it } from 'vitest';
import { t } from '@/i18n';
import { lineError, type GoodnotesLine } from '@/lib/goodnotes';
import { lineText, notTakenText } from './goodnotesReport';

const line = (patch: Partial<GoodnotesLine>): GoodnotesLine => ({
  title: 'Carnet',
  path: 'Carnet.goodnotes',
  status: 'created',
  pages: 3,
  pagesAdded: 3,
  pagesUpdated: 0,
  pagesKept: 0,
  pagesDeleted: 0,
  pagesMissing: 0,
  pagesUnknown: 0,
  backgroundsMissing: 0,
  notTaken: { strokes: 0, texts: 0, images: 0, unknown: 0, unreadablePages: 0 },
  error: null,
  pageId: null,
  ...patch,
});

describe('phrases du bilan Goodnotes', () => {
  it('dit ce qu’un carnet est devenu', () => {
    expect(lineText(line({}), t)).toBe('créé · 3 pages');
    expect(
      lineText(line({ status: 'updated', pagesAdded: 1, pagesKept: 2, pagesDeleted: 1 }), t),
    ).toBe(
      'mis à jour · 1 page ajoutée · 2 pages modifiées dans Inkoi, gardées · 1 page supprimée dans Inkoi, pas remise',
    );
    expect(
      lineText(line({ status: 'failed', pagesAdded: 0, error: 'goodnotes.truncated' }), t),
    ).toBe('pas importé : carnet tronqué');
    expect(lineText(line({ status: 'alreadyThere', pagesAdded: 0 }), t)).toBe(
      'déjà importé, laissé tel quel',
    );
  });

  it('dit ce qui n’est pas repris, sans les comptes nuls', () => {
    expect(
      notTakenText({ strokes: 12, texts: 0, images: 1, unknown: 0, unreadablePages: 2 }, t),
    ).toBe('12 tracés · 1 image · 2 pages aux éléments illisibles');
  });

  it('ramène un code d’erreur inconnu à une erreur de lecture', () => {
    expect(lineError('goodnotes.tooLarge')).toBe('tooLarge');
    expect(lineError('database')).toBe('database');
    expect(lineError('goodnotes.nouveau')).toBe('io');
    expect(lineError(null)).toBeNull();
  });
});
