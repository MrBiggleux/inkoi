import { describe, expect, it, vi } from 'vitest';
import shared from '../../../crates/inkoi-book/tests/fixtures/block_ref_cases.json';
import {
  blockIds,
  citableBlocks,
  citedFragment,
  ensureBlockId,
  findBlock,
  newBlockId,
  resolveBlockRefs,
  type CitedSource,
  type DocNode,
} from './blockRefs';

const p = (text: string, attrs?: Record<string, unknown>) => ({
  type: 'paragraph',
  ...(attrs ? { attrs } : {}),
  content: text ? [{ type: 'text', text }] : [],
});
const item = (text: string, sub?: unknown) => ({
  type: 'listItem',
  content: [p(text), ...(sub ? [sub] : [])],
});

const doc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Courses' }] },
    p(''),
    {
      type: 'bulletList',
      content: [item('Pain', { type: 'bulletList', content: [item('Complet')] }), item('Lait')],
    },
    p('Fin', { blockId: 'abc123' }),
    {
      type: 'columns',
      content: [{ type: 'column', content: [{ type: 'callout', content: [p('Note')] }] }],
    },
  ],
};

describe('références de bloc (#21)', () => {
  it('liste les blocs citables, éléments de liste compris', () => {
    const blocks = citableBlocks(doc);
    expect(blocks.map((b) => [b.type, b.text, b.depth])).toEqual([
      ['heading', 'Courses', 0],
      ['listItem', 'Pain', 0],
      ['listItem', 'Complet', 1],
      ['listItem', 'Lait', 0],
      ['paragraph', 'Fin', 0],
      ['callout', 'Note', 0],
    ]);
    expect(blocks[2].path).toEqual([2, 0, 1, 0]);
    expect(blocks[4].blockId).toBe('abc123');
  });

  it('pose un identifiant sans toucher au document d’origine', () => {
    const result = ensureBlockId(doc, [2, 0, 1, 0], () => 0)!;
    expect(result.changed).toBe(true);
    expect(result.blockId).toBe('aaaaaa');
    expect(findBlock(result.content, 'aaaaaa')?.type).toBe('listItem');
    expect(findBlock(doc, 'aaaaaa')).toBeNull();
    // Déjà posé : rendu tel quel.
    const again = ensureBlockId(result.content, [2, 0, 1, 0])!;
    expect(again).toMatchObject({ blockId: 'aaaaaa', changed: false });
    expect(again.content).toBe(result.content);
  });

  it('refuse un chemin qui ne mène pas à un bloc citable', () => {
    expect(ensureBlockId(doc, [2])).toBeNull();
    expect(ensureBlockId(doc, [9])).toBeNull();
  });

  it('évite les identifiants déjà pris', () => {
    const values = [0, 0, 0, 0, 0, 0, 0.99, 0, 0, 0, 0, 0];
    let i = 0;
    expect(newBlockId(new Set(['aaaaaa']), () => values[i++])).toBe('9aaaaa');
    expect(blockIds(doc)).toEqual(new Set(['abc123']));
  });

  it('montre un élément de liste cité dans sa liste, sans identifiant ni citation imbriquée', () => {
    const cited = citedFragment({
      type: 'listItem',
      attrs: { blockId: 'x' },
      content: [p('Pain'), { type: 'blockRef', attrs: { pageId: 'a', blockId: 'b' } }],
    });
    expect(cited).toEqual([
      { type: 'bulletList', content: [{ type: 'listItem', attrs: {}, content: [p('Pain')] }] },
    ]);
  });
});

describe('remplacement des citations : cas partagés avec le livre exporté (#709)', () => {
  const resolve = (ref: unknown) => {
    const before: DocNode = { type: 'paragraph' };
    const node = { type: 'blockRef', attrs: ref } as DocNode;
    return resolveBlockRefs(
      {
        type: 'doc',
        content: [{ type: 'detailsContent', content: [before, node, before] }],
      },
      async (id) => (shared.sources as Record<string, unknown>)[id] as CitedSource,
      shared.untitled,
      (issue, title) => [{ type: 'blockRef', attrs: { issue, title } }],
    ).then((doc) => doc.content![0].content!.slice(1, -1));
  };

  it.each(shared.cases)('$name', async ({ ref, expected, issue }) => {
    expect(await resolve(ref)).toEqual(issue ? [{ type: 'blockRef', attrs: issue }] : expected);
  });

  it('chaque page source n’est lue qu’une fois', async () => {
    const source = vi.fn(async () => null);
    const node = { type: 'blockRef', attrs: { pageId: 'a', blockId: 'b' } };
    const doc = { type: 'doc', content: [node, node] };
    expect(await resolveBlockRefs(doc, source, '')).toEqual({ type: 'doc', content: [] });
    expect(source).toHaveBeenCalledTimes(1);
  });
});
