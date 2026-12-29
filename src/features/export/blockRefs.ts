import { isLockedJournal } from '@/features/ai/chat';
import { resolveBlockRefs, type BlockRefIssue, type DocNode } from '@/features/editor/blockRefs';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';

/**
 * Document dont les citations de bloc et blocs synchronisés (#21) sont remplacés, pour l'export
 * ou l'impression, par le bloc cité lu dans sa page (`resolveBlockRefs`). Une entrée de journal
 * verrouillé n'est pas lue. Une citation sans bloc ne laisse rien, sauf si `missing` donne ce qui
 * la remplace (la liseuse d'un livre). Rendu tel quel sans citation.
 */
export async function withBlockRefs(
  page: Page,
  missing?: (issue: BlockRefIssue, title: string) => DocNode[],
): Promise<Page> {
  if (page.kind !== 'document' || !JSON.stringify(page.content ?? null).includes('"blockRef"'))
    return page;
  const content = await resolveBlockRefs(
    page.content as DocNode,
    async (id) => {
      if (isLockedJournal(useLibrary.getState().metas.get(id)?.appearance)) return 'locked';
      try {
        const { title, content } = await backend.getPage(id);
        const summary = useWorkspace.getState().pages.find((p) => p.id === id);
        return { title: summary?.title ?? title ?? '', content };
      } catch {
        return null;
      }
    },
    t('common.untitled'),
    missing,
  );
  return { ...page, content };
}
