import { describe, expect, it, vi } from 'vitest';

const source = {
  type: 'doc',
  content: [
    { type: 'paragraph', attrs: { blockId: 'abc123' }, content: [{ type: 'text', text: 'Idée' }] },
  ],
};
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: { getPage: vi.fn(async () => ({ content: source })) },
}));

const { withBlockRefs } = await import('./blockRefs');
const { useWorkspace } = await import('@/store/workspace');

const page = (content: unknown[]) =>
  ({ id: 'p', kind: 'document', content: { type: 'doc', content } }) as never;

describe('citations de bloc à l’export (#21)', () => {
  it('remplace la citation par le bloc cité et sa source, le bloc synchronisé par le bloc seul', async () => {
    useWorkspace.setState({ pages: [{ id: 's', title: 'Carnet' }] as never });
    const out = await withBlockRefs(
      page([
        { type: 'blockRef', attrs: { pageId: 's', blockId: 'abc123', mode: 'quote' } },
        { type: 'blockRef', attrs: { pageId: 's', blockId: 'abc123', mode: 'synced' } },
        { type: 'blockRef', attrs: { pageId: 's', blockId: 'disparu', mode: 'quote' } },
      ]),
    );
    const content = (out.content as { content: unknown[] }).content;
    expect(content).toHaveLength(2);
    expect(content[0]).toMatchObject({
      type: 'blockquote',
      content: [
        { type: 'paragraph', content: [{ text: 'Idée' }] },
        { type: 'paragraph', content: [{ text: '— Carnet' }] },
      ],
    });
    // L'identifiant du bloc cité ne passe pas dans l'export.
    expect(content[1]).toEqual({
      type: 'paragraph',
      attrs: {},
      content: [{ type: 'text', text: 'Idée' }],
    });
  });

  it('page source illisible : dite introuvable, sans faire échouer l’export', async () => {
    const { backend } = await import('@/lib/backend');
    vi.mocked(backend.getPage).mockRejectedValue(new Error('base occupée'));
    const cited = page([
      { type: 'blockRef', attrs: { pageId: 's', blockId: 'abc123', mode: 'quote' } },
      { type: 'paragraph' },
    ]);
    const missing = vi.fn(() => [{ type: 'horizontalRule' }]);
    const types = (out: { content: unknown }) =>
      (out.content as { content: { type: string }[] }).content.map((n) => n.type);
    expect(types(await withBlockRefs(cited, missing))).toEqual(['horizontalRule', 'paragraph']);
    expect(missing).toHaveBeenCalledWith('page', '');
    expect(types(await withBlockRefs(cited))).toEqual(['paragraph']);
  });

  it('laisse un document sans citation tel quel', async () => {
    const original = page([{ type: 'paragraph' }]);
    expect(await withBlockRefs(original)).toBe(original);
  });
});
