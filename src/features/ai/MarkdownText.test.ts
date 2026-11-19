import { describe, expect, it } from 'vitest';
import { markdownBlocks } from './markdownBlocks';

describe('rendu Markdown des réponses', () => {
  it('reconnaît titres, listes, cases, citations, code et paragraphes', () => {
    expect(
      markdownBlocks(
        '## Plan\n\n- [ ] Lire\n- [x] Écrire\n1. Un\n> cité\n```\nx = 1\n```\nTexte\nsuite',
      ),
    ).toEqual([
      { kind: 'heading', level: 2, text: 'Plan' },
      {
        kind: 'list',
        ordered: false,
        items: [
          { text: 'Lire', checked: false },
          { text: 'Écrire', checked: true },
        ],
      },
      { kind: 'list', ordered: true, items: [{ text: 'Un', checked: null }] },
      { kind: 'quote', text: 'cité' },
      { kind: 'code', text: 'x = 1' },
      { kind: 'paragraph', text: 'Texte\nsuite' },
    ]);
  });
});
