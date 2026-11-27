import { isLockedJournal } from '@/features/ai/chat';
import { citedFragment, findBlock, type DocNode } from '@/features/editor/blockRefs';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';

/**
 * Document dont les citations de bloc et blocs synchronisés (#21) sont remplacés, pour l'export
 * ou l'impression, par le bloc cité lu dans sa page : en citation suivie de sa source (`quote`),
 * ou tel quel (`synced`). Chaque page source n'est lue qu'une fois ; une entrée de journal
 * verrouillé, une page supprimée ou un bloc disparu ne laissent rien. Rendu tel quel sans
 * citation.
 */
export async function withBlockRefs(page: Page): Promise<Page> {
  if (page.kind !== 'document' || !JSON.stringify(page.content ?? null).includes('"blockRef"'))
    return page;
  const sources = new Map<string, Promise<unknown>>();
  const read = (id: string) => {
    let pending = sources.get(id);
    if (!pending) {
      pending = backend.getPage(id).then(
        (p) => p.content,
        () => null,
      );
      sources.set(id, pending);
    }
    return pending;
  };
  const resolve = async (node: DocNode): Promise<DocNode[]> => {
    const { pageId, blockId, mode } = node.attrs ?? {};
    if (typeof pageId !== 'string' || typeof blockId !== 'string') return [];
    if (isLockedJournal(useLibrary.getState().metas.get(pageId)?.appearance)) return [];
    const block = findBlock(await read(pageId), blockId);
    if (!block) return [];
    const fragment = citedFragment(block);
    if (mode === 'synced') return fragment;
    const summary = useWorkspace.getState().pages.find((p) => p.id === pageId);
    const source = `— ${summary?.title || t('common.untitled')}`;
    return [
      {
        type: 'blockquote',
        content: [
          ...fragment,
          {
            type: 'paragraph',
            content: [{ type: 'text', text: source, marks: [{ type: 'italic' }] }],
          },
        ],
      },
    ];
  };
  const visit = async (node: DocNode): Promise<DocNode> => {
    if (!node.content) return node;
    const content: DocNode[] = [];
    for (const child of node.content)
      content.push(...(child.type === 'blockRef' ? await resolve(child) : [await visit(child)]));
    return { ...node, content };
  };
  return { ...page, content: await visit(page.content as DocNode) };
}
