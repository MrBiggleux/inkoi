import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { findMatches } from './pageSearch';

const schema = getSchema([StarterKit]);
const doc = (...paragraphs: unknown[]) =>
  Node.fromJSON(schema, { type: 'doc', content: paragraphs });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, marks });

/** Texte trouvé à chaque occurrence. */
const found = (d: Node, query: string) =>
  findMatches(d, query).map((m) => d.textBetween(m.from, m.to));

describe('recherche dans la page', () => {
  it('ignore la casse et les accents', () => {
    const d = doc(p(text('Été comme hiver, l’été passe.')), p(text('ETE')));
    expect(found(d, 'ete')).toEqual(['Été', 'été', 'ETE']);
    expect(found(d, 'ÉTÉ')).toEqual(['Été', 'été', 'ETE']);
  });

  it('traverse les marques, pas les paragraphes', () => {
    const d = doc(
      p(text('bon'), text('jour', [{ type: 'bold' }])),
      p(text('bon')),
      p(text('jour')),
    );
    expect(found(d, 'bonjour')).toEqual(['bonjour']);
    expect(found(d, 'bon')).toHaveLength(2);
  });

  it('garde les positions avec des caractères hors du plan de base', () => {
    const d = doc(p(text('🙂 café 🙂 café')));
    expect(found(d, 'cafe')).toEqual(['café', 'café']);
  });

  it('ne trouve rien pour une recherche vide ou absente', () => {
    const d = doc(p(text('texte')));
    expect(findMatches(d, '')).toEqual([]);
    expect(findMatches(d, '   ')).toEqual([]);
    expect(findMatches(d, 'zzz')).toEqual([]);
  });

  it('ne chevauche pas deux occurrences', () => {
    expect(found(doc(p(text('aaaa'))), 'aa')).toEqual(['aa', 'aa']);
  });
});
