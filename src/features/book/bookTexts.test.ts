import { readFileSync, writeFileSync } from 'node:fs';
import { getSchema } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { docBlocks, children, plainText, type PMNode } from '@/features/export/prosemirror';
import { documentExtensions } from '@/features/editor/extensions';
import { formatQuantity } from '@/features/recipes/ingredients';
import { LANGUAGES, type Language } from '@/i18n';
import type { BookTexts } from '@/lib/backend';
import { formatAbsoluteDate } from '@/lib/naturalDate';
import { useLanguageStore } from '@/store/language';
import { bookTexts } from './bookTexts';

/*
 * Fixture commune avec le cœur (`crates/inkoi-book/src/cards.rs`) : ce que le livre écrit de chaque
 * élément de l'éditeur. Un texte de l'interface a changé ? `BOOK_FIXTURE=write` la met à jour.
 */
const FIXTURE = 'crates/inkoi-book/tests/fixtures/editor_blocks.json';
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  texts: Record<Language, BookTexts>;
  nodes: Record<string, { book?: string; figure?: true; absent?: string }>;
  dates: ({ attrs: { date: string; time: string | null } } & Record<Language, string>)[];
  quantities: [number, string, string][];
  tasks: ({ attrs: Record<string, unknown>; content: PMNode[] } & Record<Language, string>)[];
};
const speak = (language: Language) => useLanguageStore.setState({ language });

afterEach(() => speak('fr'));

describe('éléments de l’éditeur dans un livre (#718)', () => {
  it('chaque type de l’éditeur a son sort dans la fixture : aucun ne disparaît en silence', () => {
    const { doc: _doc, ...nodes } = getSchema(documentExtensions('page', true)).nodes;
    // Un type manque ? Décider ce que le livre en fait (`cards.rs`), puis l'ajouter à la fixture.
    expect(Object.keys(fixture.nodes).sort()).toEqual(Object.keys(nodes).sort());
    for (const [name, { book, figure, absent }] of Object.entries(fixture.nodes))
      expect(!!absent, name).toBe(!book && !figure);
  });

  it('le cœur est essayé avec les textes que l’interface envoie', () => {
    const texts = Object.fromEntries(LANGUAGES.map((l) => [l.code, bookTexts(l.code)]));
    if (process.env.BOOK_FIXTURE === 'write')
      writeFileSync(FIXTURE, `${JSON.stringify({ ...fixture, texts }, null, 2)}\n`);
    else expect(fixture.texts).toEqual(texts);
  });

  it('dates et quantités : comme dans l’application', () => {
    for (const { attrs, ...expected } of fixture.dates)
      for (const { code } of LANGUAGES) {
        speak(code);
        expect(formatAbsoluteDate(attrs)).toBe(expected[code]);
      }
    for (const [value, unit, expected] of fixture.quantities)
      // Seules différences : ces signes, absents des polices du livre.
      expect(
        formatQuantity(value, unit, 'fr-FR')
          .replace('\u202f', '\u00a0')
          .replace('⅓', '1/3')
          .replace('⅔', '2/3'),
      ).toBe(expected);
  });
});

describe('échéance d’une tâche (#729)', () => {
  it('l’export d’un document l’écrit comme le livre', () => {
    for (const { attrs, content, ...expected } of fixture.tasks)
      for (const { code } of LANGUAGES) {
        speak(code);
        const task = { type: 'taskList', content: [{ type: 'taskItem', attrs, content }] };
        const [list] = docBlocks({ type: 'doc', content: [task] });
        const lines = children(children(list)[0]).map(plainText);
        expect(lines.join('\n'), JSON.stringify(attrs)).toBe(expected[code]);
      }
  });
});

describe('langue des textes d’un livre', () => {
  it('celle du livre, pas celle de l’application', () => {
    speak('en');
    expect(bookTexts('fr')).toEqual(fixture.texts.fr);
    expect(bookTexts('fr-CA').tracker).toEqual(fixture.texts.fr.tracker);
    expect(bookTexts('en-US').fullDate).toBe('{weekday}, {month} {day}, {year}');
    expect(bookTexts('en_US').fullDate).toBe('{weekday}, {month} {day}, {year}');
  });

  it('sans langue déclarée, ou illisible : celle de l’application', () => {
    speak('sr');
    for (const tag of [undefined, '', ' ', 'français', '12'])
      expect(bookTexts(tag), tag).toEqual(fixture.texts.sr);
  });

  it('une langue qu’Inkoi ne parle pas : ses dates, et les mots de l’application', () => {
    const texts = bookTexts('de');
    expect(texts.months[2]).toBe('März');
    expect(texts.weekdays[0]).toBe('Montag');
    expect(texts.fullDate).toBe('{weekday}, {day}. {month} {year}');
    expect(texts.dateTime).toBe('{day}, {time}');
    expect(texts.tracker).toEqual(fixture.texts.fr.tracker);
  });

  it('le serbe reste en latin, sauf si le livre demande le cyrillique', () => {
    expect(bookTexts('sr-RS')).toEqual(fixture.texts.sr);
    expect(bookTexts('sr-Cyrl').months[2]).toBe('март');
  });
});
