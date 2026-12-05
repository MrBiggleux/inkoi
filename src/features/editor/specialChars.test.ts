import { describe, expect, it } from 'vitest';
import { LANGUAGES, translate } from '@/i18n';
import {
  ALL_SPECIAL_CHARS,
  MAX_RECENT_CHARS,
  recentSpecialChars,
  recordSpecialChar,
  searchSpecialChars,
  SPECIAL_CHAR_GROUPS,
} from './specialChars';

const found = (query: string) => searchSpecialChars(query).map((c) => c.char);

describe('caractères spéciaux', () => {
  it('chaque caractère a un nom dans les trois langues, et un nom court s’il est invisible', () => {
    for (const language of LANGUAGES)
      for (const c of ALL_SPECIAL_CHARS) {
        expect(translate(language.code, `specialChars.names.${c.id}` as never)).not.toContain(
          'specialChars.',
        );
        if (c.named)
          expect(translate(language.code, `specialChars.short.${c.id}` as never)).not.toContain(
            'specialChars.',
          );
      }
    expect(new Set(ALL_SPECIAL_CHARS.map((c) => c.id)).size).toBe(ALL_SPECIAL_CHARS.length);
  });

  it('catégories demandées, avec les lettres serbes et leurs capitales', () => {
    expect(Object.keys(SPECIAL_CHAR_GROUPS)).toEqual(
      expect.arrayContaining([
        'typography',
        'letters',
        'currencies',
        'math',
        'arrows',
        'symbols',
        'fractions',
      ]),
    );
    const letters = SPECIAL_CHAR_GROUPS.letters.map((c) => c.char).join('');
    for (const ch of 'œŒæÆçßñčČćĆđĐšŠžŽ') expect(letters).toContain(ch);
    const typography = SPECIAL_CHAR_GROUPS.typography.map((c) => c.char).join('');
    for (const ch of '«»“”‘’–—…·•  ') expect(typography).toContain(ch);
  });

  it('recherche par nom dans n’importe quelle langue, par début de mot', () => {
    expect(found('em dash')).toEqual(['—']);
    expect(found('cadratin')).toEqual(['–', '—']);
    expect(found('insécable')).toEqual(expect.arrayContaining([' ', ' ']));
    expect(found('nedeljivi')).toEqual(expect.arrayContaining([' ', ' ']));
    expect(found('fine insecable')).toEqual([' ']);
    expect(found('euro')).toEqual(['€']);
    expect(found('demi')).toEqual(expect.arrayContaining(['½', '–']));
    expect(found('un demi')).toEqual(['½']);
    expect(found('trema')).toEqual(['Ÿ']);
    // Règle commune du repli (#520) : le nom se trouve sans son tiret ni ses guillemets.
    expect(found('demi cadratin')).toEqual(['–']);
    expect(found('« demi—cadratin »')).toEqual(['–']);
    expect(found('d barre serbe')).toEqual(['đ', 'Đ']);
    // Même découpe que les noms (tirets, apostrophes, parenthèses).
    expect(found('demi-cadratin')).toEqual(['–']);
    expect(found('tiret demi-cadratin')).toEqual(['–']);
    expect(found('non-breaking hyphen')).toEqual(['\u2011']);
    expect(found("trait d'union")).toEqual(expect.arrayContaining(['\u2011', '\u00ad']));
    expect(found('trait d’union')).toEqual(expect.arrayContaining(['\u2011', '\u00ad']));
    expect(found('point d’exclamation')).toEqual(['¡']);
    expect(found('crtica (en)')).toEqual(['–']);
  });

  it('recherche par caractère ou par code', () => {
    expect(found('é')).toEqual(['É']);
    expect(found('e')).toEqual(['É', 'È', 'Ê']);
    expect(found('»')).toEqual(['»']);
    expect(found('U+00A0')).toEqual([' ']);
    expect(found('U+A0')).toEqual(['\u00a0']);
    expect(found('u+2014')).toEqual(['—']);
    expect(found('--')).toEqual([]);
    expect(found(' - ’ ')).toEqual([]);
    expect(found('2014')).toEqual(['—']);
  });

  it('récents : le dernier en tête, sans doublon, bornés', () => {
    localStorage.clear();
    recordSpecialChar('euro');
    recordSpecialChar('mdash');
    recordSpecialChar('euro');
    expect(recentSpecialChars().map((c) => c.char)).toEqual(['€', '—']);
    for (const c of ALL_SPECIAL_CHARS.slice(0, 30)) recordSpecialChar(c.id);
    expect(recentSpecialChars()).toHaveLength(MAX_RECENT_CHARS);
    localStorage.setItem('notylus.specialChars.recents', '{"pas":"une liste"}');
    expect(recentSpecialChars()).toEqual([]);
  });
});
