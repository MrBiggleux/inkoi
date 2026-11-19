import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { readSpellSettings } from '@/store/spell';
import { documentExtensions } from './extensions';
import { blockText, documentWords } from './spellcheck';

const editor = (content: unknown) =>
  new Editor({ extensions: documentExtensions('page'), content: content as never });

describe('orthographe : mots du document', () => {
  it('garde la position de chaque mot, code et nœuds remplacés par des espaces', () => {
    const e = editor({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Voir ' },
            { type: 'text', text: 'useMemo', marks: [{ type: 'code' }] },
            { type: 'text', text: ' puis relire' },
          ],
        },
        { type: 'codeBlock', content: [{ type: 'text', text: 'const fautte = 1' }] },
      ],
    });
    const words = documentWords(e.state.doc);
    expect(words.map((w) => w.word)).toEqual(['Voir', 'puis', 'relire']);
    for (const w of words) expect(e.state.doc.textBetween(w.from, w.to)).toBe(w.word);
    expect(blockText(e.state.doc.firstChild!)).toBe('Voir ' + ' '.repeat(7) + ' puis relire');
    e.destroy();
  });
});

describe('orthographe : réglage', () => {
  it('active par défaut et nettoie langues et mots', () => {
    expect(readSpellSettings(null)).toEqual({ enabled: true, languages: [], words: [] });
    expect(
      readSpellSettings({ enabled: false, languages: ['fr', 'klingon'], words: ['Inkoi', ' ', 3] }),
    ).toEqual({ enabled: false, languages: ['fr'], words: ['Inkoi'] });
  });
});
