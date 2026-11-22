import { expandPageTrees } from '@/features/editor/pageTreeModel';
import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';

/**
 * Page dont les blocs « Sommaire des pages » (E1.2) sont dépliés en listes de titres, d'après
 * l'arbre au moment de l'export ou de l'impression. Rendue telle quelle sans sommaire.
 */
export function withPageTrees(page: Page): Page {
  if (page.kind !== 'document') return page;
  const content = expandPageTrees(
    page.content,
    useWorkspace.getState().pages,
    page.id,
    t('common.untitled'),
  );
  return content === page.content ? page : { ...page, content };
}
